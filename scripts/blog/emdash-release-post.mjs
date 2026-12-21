// emdash-release-post.mjs — create the FAZ release article on fabiodalez.it.
//
// fabiodalez.it is an EmDash site (Astro + SQLite), no longer WordPress. The
// server process reads data/emdash.db on every request, so a post written
// here is live at once, with no build. This script is copied to the site's
// scripts/ directory by publish-release-post.sh and run from the site root,
// because it needs the site's own node_modules (emdash, sharp, the HTML
// converter). It follows scripts/sync-wp.mjs, the site's own importer:
// ContentRepository creates the post and its revision, htmlToPortableText
// converts the body, and the post joins the existing FAZ category.
//
// Usage (from the site root):
//   node scripts/faz-release-post.mjs --version=1.43.0 --html=body.html \
//     [--image=shot.png] [--title="…"] [--draft] [--apply] [--database=data/emdash.db]
//
// Without --apply nothing is written: the script converts, checks and prints
// what it would create. With --apply the image file is written first and the
// database changes run in one transaction; if the transaction fails, the file
// is removed again.
import {readFileSync, writeFileSync, unlinkSync, existsSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {Kysely} from 'kysely'
import {ContentRepository, MediaRepository} from 'emdash'
import {createDialect} from 'emdash/db/sqlite'
import {extractText, htmlToPortableText} from '@emdash-cms/gutenberg-to-portable-text'
import {ulid} from 'ulidx'
import sharp from 'sharp'

const {values: args} = parseArgs({options: {
  version: {type: 'string'}, html: {type: 'string'}, image: {type: 'string'}, title: {type: 'string'},
  draft: {type: 'boolean'}, apply: {type: 'boolean'},
  database: {type: 'string', default: 'data/emdash.db'}, uploads: {type: 'string', default: 'data/uploads'},
}})

const fail = (message) => { console.error('FAIL: ' + message); process.exit(1) }
const locale = 'it'
const section = 'faz'

if (!/^\d+\.\d+\.\d+$/.test(args.version ?? '')) fail('--version=X.Y.Z required')
if (!args.html || !existsSync(args.html)) fail('--html=<file> required')
if (args.image && !existsSync(args.image)) fail('image not found: ' + args.image)
if (!existsSync(args.database)) fail('database not found: ' + args.database)

const slug = 'faz-cookie-manager-' + args.version.replaceAll('.', '-')
const title = args.title || 'FAZ Cookie Manager ' + args.version
const html = readFileSync(args.html, 'utf8')
const content = htmlToPortableText(html)
if (!content.length) fail('the article converted to no blocks')

// The excerpt is the opening paragraph; the meta description its first
// sentences, cut on a word boundary under the length search engines show.
const firstParagraph = html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)
const excerpt = firstParagraph ? extractText(firstParagraph[1]).replace(/\s+/g, ' ').trim() : ''
if (!excerpt) fail('the article has no opening paragraph for the excerpt')
let description = ''
// A sentence ends at . ! ? followed by a space and a capital, or by the end:
// the dots of a version number ("1.43.0") are not sentence ends.
for (const sentence of excerpt.match(/[\s\S]*?[.!?:](?=\s+[A-ZÀ-Ý]|$)/g) ?? [excerpt]) {
  if ((description + sentence).trim().length > 158) break
  description = (description + sentence).trim()
}
if (!description) description = excerpt.slice(0, 155).replace(/\s+\S*$/, '') + '…'
const alt = 'Il banner di consenso di FAZ Cookie Manager ' + args.version

const db = new Kysely({dialect: createDialect({url: args.database})})
let written = null
try {
  const staging = await db.selectFrom('options').select('value').where('name', '=', 'site:staging').executeTakeFirst()
  const existing = await db.selectFrom('ec_posts').select(['id', 'status', 'deleted_at'])
    .where('slug', '=', slug).where('locale', '=', locale).executeTakeFirst()
  if (existing) fail(`a post with slug '${slug}' already exists (${existing.id}, ${existing.deleted_at ? 'in the trash' : existing.status}); delete it first, or bump the version`)
  const term = await db.selectFrom('taxonomies').select(['id', 'translation_group'])
    .where('name', '=', 'category').where('slug', '=', section).where('locale', '=', locale).executeTakeFirst()
  if (!term) fail(`category '${section}' not found`)

  let image = null
  if (args.image) {
    // The cover is shown at 1920x1008 on the article and in the category list;
    // the 1.42.0 post set that size, and a 2400px PNG is ten times heavier.
    const bytes = await sharp(readFileSync(args.image)).resize(1920, 1008, {fit: 'cover', position: 'top'})
      .webp({quality: 82}).toBuffer()
    image = {bytes, key: ulid() + '.webp', hash: createHash('sha256').update(bytes).digest('hex')}
  }

  console.log(`site:staging=${staging?.value} database=${args.database}`)
  console.log(`title:   ${title}`)
  console.log(`slug:    /${section}/${slug}/`)
  console.log(`status:  ${args.draft ? 'draft' : 'published'}`)
  console.log(`blocks:  ${content.length}`)
  console.log(`excerpt: ${excerpt.slice(0, 120)}…`)
  console.log(`meta:    ${description}`)
  console.log(`image:   ${image ? `${image.key} (${image.bytes.length} bytes, webp 1920x1008)` : '<none>'}`)
  if (!args.apply) { console.log('Preview only: nothing was written (pass --apply).'); process.exit(0) }

  if (image) {
    written = join(args.uploads, image.key)
    writeFileSync(written, image.bytes, {flag: 'wx', mode: 0o600})
  }
  const now = new Date().toISOString()
  const id = await db.transaction().execute(async (trx) => {
    let featured = null
    if (image) {
      const media = await new MediaRepository(trx).create({
        filename: slug + '.webp', mimeType: 'image/webp', size: image.bytes.length, width: 1920, height: 1008,
        alt, storageKey: image.key, contentHash: image.hash,
      })
      featured = {provider: 'local', id: media.id, alt, width: 1920, height: 1008, mimeType: 'image/webp',
        filename: slug + '.webp', meta: {storageKey: image.key}}
    }
    const metaTitle = title + ' - Fabiodalez.'
    const data = {
      title, section, content, excerpt, featured_image: featured, image_alt: featured ? alt : '',
      meta_title: metaTitle, meta_description: description, social_title: metaTitle, social_description: '',
      social_image: featured ? '/_emdash/api/media/file/' + image.key : '',
      wp_robots: 'follow, index, max-snippet:-1, max-video-preview:-1, max-image-preview:large',
    }
    const repo = new ContentRepository(trx)
    const created = await repo.create({type: 'posts', slug, status: args.draft ? 'draft' : 'published', locale, data,
      createdAt: now, publishedAt: args.draft ? undefined : now})
    await trx.insertInto('content_taxonomies').values({collection: 'posts', entry_id: created.id, taxonomy_id: term.translation_group ?? term.id}).execute()
    await trx.insertInto('_emdash_seo').values({collection: 'posts', content_id: created.id, seo_title: metaTitle,
      seo_description: description, seo_image: null, seo_no_index: 0}).execute()
    if (!args.draft) await repo.publish('posts', created.id, now)
    return created.id
  })
  written = null
  console.log(`CREATED ${id} https://fabiodalez.it/${section}/${slug}/`)
} catch (error) {
  if (written) { try { unlinkSync(written) } catch {} }
  fail(error.message)
} finally {
  await db.destroy()
}
