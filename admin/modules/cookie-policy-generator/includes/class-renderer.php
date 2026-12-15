<?php
/**
 * Class Renderer file — orchestrates Generator + cookie-list + disclaimer.
 *
 * Spec: specs/002-cookie-policy-generator/spec.md FR-03 + FR-04 + FR-06
 *
 * Pipeline (called by the shortcode handler):
 *   1. Resolve lang  (request override > admin default > get_locale)
 *   2. Resolve jurisdiction  (request override > admin default > gdpr-strict)
 *   3. Load scaffold via Generator::resolve_template_path()
 *   4. Apply safe, section-level gettext overrides for the active locale
 *   5. Build data array (admin settings + cookie list + jurisdiction-specific refs)
 *   6. Substitute placeholders via Generator::substitute()
 *   7. Convert markdown → HTML via Generator::markdown_to_html()
 *   8. Append the configured/localized disclaimer
 *   9. wp_kses_post the whole thing for output safety
 *
 * @package FazCookie\Admin\Modules\Cookie_Policy_Generator\Includes
 * @since   1.16.0
 */

namespace FazCookie\Admin\Modules\Cookie_Policy_Generator\Includes;

use FazCookie\Includes\Cookie_Content_I18n;
use FazCookie\Includes\Email_Obfuscation;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

// The renderer is routinely loaded by hand (unit suites, CLI tools) with no
// autoloader and no plugin bootstrap, so every class the render pipeline hard-
// depends on is pulled in here: loading this one file has to be enough to
// render. Document_Registry::build() reads its coordinates off Generator and
// Template_Translations, so requiring only the two registry files would move
// the old "Class not found" fatal from render() into the registry instead of
// removing it.
require_once __DIR__ . '/class-generator.php';
require_once __DIR__ . '/class-template-translations.php';
require_once __DIR__ . '/class-section-overrides.php';
require_once __DIR__ . '/class-document-config.php';
require_once __DIR__ . '/class-document-registry.php';
require_once dirname( __DIR__, 4 ) . '/includes/class-cookie-content-i18n.php';
require_once dirname( __DIR__, 4 ) . '/includes/class-email-obfuscation.php';

/**
 * Cookie policy renderer.
 *
 * @class    Renderer
 * @since    1.16.0
 */
class Renderer {

	const SETTINGS_OPTION = 'faz_cookie_policy_data';

	/**
	 * Static cache for the cookie-list HTML — FR-06 mandates 5min TTL via
	 * wp_cache; this is the per-request micro-cache so the same shortcode
	 * called twice on the same page doesn't re-render the list.
	 *
	 * @var array<string,string>
	 */
	private static $cookie_list_cache = array();

	/**
	 * Per-request micro-cache for the collected third-country transfer
	 * disclosures, keyed by language. Mirrors $cookie_list_cache; the shared
	 * wp_cache (group faz_cookie_policy, 5 min TTL) backs it across requests.
	 *
	 * @var array<string,array>
	 */
	private static $transfer_cache = array();

	/**
	 * Visitor-facing inventory shared only within the current request. The final
	 * rendered surfaces retain their mandated five-minute object caches; keeping
	 * this intermediate cache request-local prevents a late cache miss from
	 * extending stale database rows for a second five-minute window.
	 *
	 * @var array<int,array<string,mixed>>|null
	 */
	private static $public_cookie_rows_cache = null;

	/**
	 * How the policy names its controller when no name is saved, in each
	 * template language.
	 *
	 * Every scaffold opens with the controller as the SUBJECT of the sentence
	 * that also states the law the document is written under (`explains how
	 * **{{COMPANY_NAME}}** ("we" …) uses cookies …, in compliance with the
	 * California Consumer Privacy Act …`). Dropping that sentence for want of
	 * a name took the applicable law out of the document. Each formula is a
	 * nominative subject that agrees with the verb that follows it in every
	 * scaffold of its language, and none of them names a legal role (the
	 * same phrase serves the GDPR, CCPA, LGPD and POPIA texts).
	 *
	 * Deliberately not gettext: the formula has to fit the bundled sentence
	 * it is inserted into, and a translation written without that sentence
	 * in view could break the grammar the scaffold relies on.
	 */
	const UNNAMED_CONTROLLER_LABELS = array(
		'en'    => 'the operator of this website',
		'it'    => 'il titolare di questo sito',
		'fr'    => "l'exploitant de ce site",
		'de'    => 'der Betreiber dieser Website',
		'es'    => 'el titular de este sitio web',
		'pt-BR' => 'o responsável por este site',
		'bg'    => 'операторът на този уебсайт',
		'cs'    => 'provozovatel tohoto webu',
		'nl'    => 'de beheerder van deze website',
		'hr'    => 'voditelj ove web stranice',
		'tr'    => 'bu web sitesinin işletmecisi',
	);

	/**
	 * Words a scaffold puts before the controller name that only fit a
	 * company name, removed with it: `jak společnost **{{COMPANY_NAME}}**`
	 * ("how the company …") in Czech, and the article of `como a
	 * **{{COMPANY_NAME}}**` in Portuguese, which would otherwise read
	 * `společnost provozovatel` and `a o responsável`.
	 */
	const UNNAMED_CONTROLLER_LEAD_WORDS = array(
		'cs'    => array( 'společnost' ),
		'pt-BR' => array( 'a' ),
	);

	/**
	 * "None declared." in each template language: the services list when no
	 * third-party service is declared. Used when the site has no translation
	 * in the policy locale (policy_label()); the six with a catalogue match it.
	 */
	const NONE_DECLARED_LABELS = array(
		'en'    => 'None declared.',
		'it'    => 'Nessuno dichiarato.',
		'fr'    => 'Aucun déclaré.',
		'de'    => 'Keine angegeben.',
		'es'    => 'Ninguno declarado.',
		'pt-BR' => 'Nenhum declarado.',
		'bg'    => 'Няма декларирани.',
		'cs'    => 'Žádná deklarovaná.',
		'nl'    => 'Geen opgegeven.',
		'hr'    => 'Nije navedena.',
		'tr'    => 'Beyan edilmedi.',
	);

	/**
	 * "No cookies declared." in each template language: the "Cookies used"
	 * section when the inventory is empty, which otherwise left its heading
	 * standing over nothing.
	 */
	const NO_COOKIES_DECLARED_LABELS = array(
		'en'    => 'No cookies declared.',
		'it'    => 'Nessun cookie dichiarato.',
		'fr'    => 'Aucun cookie déclaré.',
		'de'    => 'Keine Cookies angegeben.',
		'es'    => 'Ninguna cookie declarada.',
		'pt-BR' => 'Nenhum cookie declarado.',
		'bg'    => 'Няма декларирани бисквитки.',
		'cs'    => 'Žádné deklarované soubory cookie.',
		'nl'    => 'Geen cookies opgegeven.',
		'hr'    => 'Nema navedenih kolačića.',
		'tr'    => 'Çerez beyan edilmedi.',
	);

	/**
	 * Jurisdictions whose scaffolds state how long the consent log is kept, and
	 * therefore receive the {{CONSENT_RECORD_RETENTION}} placeholder.
	 *
	 * @var string[]
	 */
	const CONSENT_RECORD_RETENTION_JURISDICTIONS = array( 'gdpr-strict', 'lgpd-brazil', 'turkey-kvkk' );

	/**
	 * The two consent models the California notice can describe.
	 *
	 * Opt-out: nothing is held back before a choice, and analytics and
	 * advertising run until the visitor uses "Do Not Sell or Share" or sends
	 * Global Privacy Control. Opt-in: everything waits for consent. Which one
	 * is true depends on the banner, so the notice cannot fix it in its text:
	 * see ccpa_consent_model().
	 */
	const CCPA_MODEL_OPT_OUT = 'opt-out';
	const CCPA_MODEL_OPT_IN  = 'opt-in';

	/**
	 * The sentences of the California notice that depend on the consent model,
	 * in each template language: token => model => language => Markdown.
	 *
	 * The `en` entries are the gettext msgids of ccpa_mode_strings(), so the
	 * locales with a catalogue translate both variants; this table is what
	 * a policy language with no installed locale reads (policy_label()), as
	 * for every other fixed label of the document.
	 */
	const CCPA_MODE_LABELS = array(
		'CCPA_ANALYTICS_PURPOSE'      => array(
			self::CCPA_MODEL_OPT_OUT => array(
				'en'    => 'Conduct analytics (analytics cookies are active by default)',
				'it'    => 'Svolgere analisi statistiche (i cookie analitici sono attivi per impostazione predefinita)',
				'fr'    => 'Réaliser des analyses (les cookies analytiques sont actifs par défaut)',
				'de'    => 'Analysen durchführen (Analyse-Cookies sind standardmäßig aktiv)',
				'es'    => 'Análisis (las cookies analíticas están activas de forma predeterminada)',
				'pt-BR' => 'Realizar análises (os cookies analíticos ficam ativos por padrão)',
				'bg'    => 'Провеждане на анализи (аналитичните бисквитки са активни по подразбиране)',
				'cs'    => 'Provádění analýz (analytické cookies jsou ve výchozím nastavení aktivní)',
				'nl'    => 'Analyses uitvoeren (analytische cookies zijn standaard actief)',
				'hr'    => 'Provođenje analitike (analitički kolačići aktivni su prema zadanim postavkama)',
				'tr'    => 'Analitik yürütmek (analitik çerezler varsayılan olarak etkindir)',
			),
			self::CCPA_MODEL_OPT_IN  => array(
				'en'    => 'Conduct analytics with your consent',
				'it'    => 'Svolgere analisi statistiche con il tuo consenso',
				'fr'    => 'Réaliser des analyses avec votre consentement',
				'de'    => 'Analysen mit Ihrer Einwilligung durchführen',
				'es'    => 'Análisis con su consentimiento',
				'pt-BR' => 'Realizar análises com o seu consentimento',
				'bg'    => 'Провеждане на анализи с вашето съгласие',
				'cs'    => 'Provádění analýz na základě vašeho souhlasu',
				'nl'    => 'Analyses uitvoeren met uw toestemming',
				'hr'    => 'Provođenje analitike uz vašu privolu',
				'tr'    => 'Onayınızla analitik yürütmek',
			),
		),
		'CCPA_ADVERTISING_PURPOSE'    => array(
			self::CCPA_MODEL_OPT_OUT => array(
				'en'    => 'Personalize advertising (advertising cookies are active by default, **until you opt out**)',
				'it'    => "Personalizzare la pubblicità (i cookie pubblicitari sono attivi per impostazione predefinita, **finché non eserciti l'opt-out**)",
				'fr'    => "Personnaliser la publicité (les cookies publicitaires sont actifs par défaut, **jusqu'à ce que vous vous y opposiez (opt-out)**)",
				'de'    => 'Werbung personalisieren (Werbe-Cookies sind standardmäßig aktiv, **bis Sie widersprechen (Opt-out)**)',
				'es'    => 'Publicidad personalizada (las cookies publicitarias están activas de forma predeterminada, **hasta que usted opte por la exclusión**)',
				'pt-BR' => 'Personalizar a publicidade (os cookies de publicidade ficam ativos por padrão, **até que você opte pela exclusão**)',
				'bg'    => 'Персонализиране на рекламата (рекламните бисквитки са активни по подразбиране, **докато не се откажете (opt-out)**)',
				'cs'    => 'Personalizace reklamy (reklamní cookies jsou ve výchozím nastavení aktivní, **dokud nevyužijete právo na odmítnutí (opt-out)**)',
				'nl'    => 'Advertenties personaliseren (advertentiecookies zijn standaard actief, **totdat u zich afmeldt**)',
				'hr'    => 'Personalizacija oglašavanja (oglašivački kolačići aktivni su prema zadanim postavkama, **dok se ne izuzmete**)',
				'tr'    => 'Reklamları kişiselleştirmek (reklam çerezleri varsayılan olarak etkindir, **siz çekilene kadar**)',
			),
			self::CCPA_MODEL_OPT_IN  => array(
				'en'    => 'Personalize advertising **only with your opt-in consent**',
				'it'    => 'Personalizzare la pubblicità **solo con il tuo consenso esplicito (opt-in)**',
				'fr'    => 'Personnaliser la publicité **uniquement avec votre consentement explicite (opt-in)**',
				'de'    => 'Werbung personalisieren, **nur mit Ihrer ausdrücklichen Einwilligung (Opt-in)**',
				'es'    => 'Publicidad personalizada **solo con su consentimiento expreso (opt-in)**',
				'pt-BR' => 'Personalizar a publicidade **somente com o seu consentimento expresso (opt-in)**',
				'bg'    => 'Персонализиране на рекламата **само с вашето изрично съгласие чрез включване (opt-in)**',
				'cs'    => 'Personalizace reklamy **výhradně s vaším výslovným souhlasem**',
				'nl'    => 'Advertenties personaliseren **uitsluitend met uw opt-in-toestemming**',
				'hr'    => 'Personalizacija oglašavanja **isključivo uz vašu izričitu privolu**',
				'tr'    => 'Reklamları **yalnızca açık katılım onayınızla** kişiselleştirmek',
			),
		),
		'CCPA_SALE_SHARING_STATEMENT' => array(
			self::CCPA_MODEL_OPT_OUT => array(
				'en'    => 'We use analytics and advertising cookies by default. Some of the resulting disclosures to the recipients listed above may be a "sale" or "sharing" of Personal Information for cross-context behavioral advertising under the CCPA. These cookies remain active until you opt out. To opt out at any time, use the opt-out control in the cookie notice ("Do Not Sell or Share My Personal Information", where shown), reopen the notice from the cookie settings icon or link, or enable Global Privacy Control in your browser.',
				'it'    => 'Utilizziamo cookie analitici e pubblicitari per impostazione predefinita. Alcune delle comunicazioni che ne derivano ai destinatari elencati sopra possono costituire una "vendita" o una "condivisione" di Informazioni Personali per pubblicità comportamentale cross-contestuale ai sensi del CCPA. Questi cookie restano attivi finché non eserciti l\'opt-out. Per farlo in qualsiasi momento, usa il controllo di opt-out nell\'avviso sui cookie ("Non vendere o condividere i miei dati personali", dove presente), riapri l\'avviso dall\'icona o dal link delle impostazioni dei cookie oppure attiva il Global Privacy Control nel tuo browser.',
				'fr'    => 'Nous utilisons par défaut des cookies analytiques et publicitaires. Certaines des divulgations qui en résultent, au profit des destinataires énumérés ci-dessus, peuvent constituer une « vente » ou un « partage » d\'Informations Personnelles à des fins de publicité comportementale intercontextuelle au sens du CCPA. Ces cookies restent actifs jusqu\'à ce que vous vous y opposiez (opt-out). Pour le faire à tout moment, utilisez la commande d\'opposition du bandeau cookies (« Ne pas vendre ou partager mes informations personnelles », lorsqu\'elle est affichée), rouvrez le bandeau depuis l\'icône ou le lien des paramètres des cookies, ou activez le Global Privacy Control dans votre navigateur.',
				'de'    => 'Wir setzen Analyse- und Werbe-Cookies standardmäßig ein. Einige der daraus folgenden Offenlegungen an die oben genannten Empfänger können nach dem CCPA einen „Verkauf“ oder ein „Teilen“ von Personal Information für kontextübergreifende verhaltensbezogene Werbung darstellen. Diese Cookies bleiben aktiv, bis Sie widersprechen (Opt-out). Dazu können Sie jederzeit das Opt-out-Bedienelement im Cookie-Hinweis verwenden („Verkaufen oder teilen Sie meine persönlichen Daten nicht“, sofern angezeigt), den Hinweis über das Symbol oder den Link für die Cookie-Einstellungen erneut öffnen oder Global Privacy Control in Ihrem Browser aktivieren.',
				'es'    => 'Utilizamos cookies analíticas y publicitarias de forma predeterminada. Algunas de las divulgaciones resultantes a los destinatarios indicados arriba pueden constituir una "venta" o un acto de "compartir" Información Personal para publicidad conductual entre contextos conforme a la CCPA. Estas cookies permanecen activas hasta que usted opte por la exclusión. Para hacerlo en cualquier momento, utilice el control de exclusión del aviso de cookies ("No vendan ni compartan mi información personal", cuando se muestre), vuelva a abrir el aviso desde el icono o el enlace de configuración de cookies o active Global Privacy Control en su navegador.',
				'pt-BR' => 'Usamos cookies analíticos e de publicidade por padrão. Algumas das divulgações resultantes aos destinatários listados acima podem constituir uma "venda" ou um "compartilhamento" de Informações Pessoais para publicidade comportamental entre contextos nos termos da CCPA. Esses cookies permanecem ativos até que você opte pela exclusão (opt-out). Para fazer isso a qualquer momento, use o controle de exclusão no aviso de cookies ("Não venda ou compartilhe minhas informações pessoais", quando exibido), reabra o aviso pelo ícone ou pelo link de configurações de cookies ou ative o Global Privacy Control no seu navegador.',
				'bg'    => 'Използваме аналитични и рекламни бисквитки по подразбиране. Някои от произтичащите от това разкривания на данни пред изброените по-горе получатели може да представляват „продажба“ или „споделяне“ на Лични данни за поведенческа реклама в различен контекст по смисъла на CCPA. Тези бисквитки остават активни, докато не се откажете (opt-out). За да се откажете по всяко време, използвайте контролата за отказ в известието за бисквитки („Do Not Sell or Share My Personal Information“, когато е показана), отворете известието отново от иконата или връзката за настройки на бисквитките или активирайте Global Privacy Control във вашия браузър.',
				'cs'    => 'Analytické a reklamní cookies používáme ve výchozím nastavení. Některá z toho plynoucí zpřístupnění údajů výše uvedeným příjemcům mohou podle CCPA představovat „prodej“ nebo „sdílení“ osobních údajů za účelem behaviorální reklamy napříč kontexty. Tyto cookies zůstávají aktivní, dokud nevyužijete právo na odmítnutí (opt-out). Kdykoli tak můžete učinit pomocí volby pro odmítnutí v liště souhlasu („Neprodávat ani nesdílet moje osobní údaje“, je-li zobrazena), kterou znovu otevřete ikonou nebo odkazem nastavení cookies, nebo zapnutím signálu Global Privacy Control ve svém prohlížeči.',
				'nl'    => 'Wij gebruiken standaard analytische cookies en advertentiecookies. Sommige van de verstrekkingen aan de hierboven genoemde ontvangers die daaruit voortvloeien, kunnen onder de CCPA een "verkoop" of het "delen" van Personal Information voor cross-context gedragsadvertenties zijn. Deze cookies blijven actief totdat u zich afmeldt. Om u op elk moment af te melden, gebruikt u de afmeldoptie in de cookiemelding ("Mijn persoonsgegevens niet verkopen of delen", indien weergegeven), opent u die melding opnieuw via het pictogram of de link voor cookie-instellingen, of schakelt u Global Privacy Control in uw browser in.',
				'hr'    => 'Analitičke i oglašivačke kolačiće upotrebljavamo prema zadanim postavkama. Neka od otkrivanja podataka gore navedenim primateljima koja iz toga proizlaze mogu prema CCPA-u predstavljati "prodaju" ili "dijeljenje" Personal Information za bihevioralno oglašavanje među kontekstima. Kolačići ostaju aktivni dok se ne izuzmete. Za izuzimanje u bilo kojem trenutku upotrijebite kontrolu za izuzimanje u obavijesti o kolačićima ("Ne prodavaj niti dijeli moje osobne podatke", ako je prikazana), ponovno otvorite obavijest putem ikone ili poveznice postavki kolačića ili u svojem pregledniku uključite Global Privacy Control.',
				'tr'    => 'Analitik ve reklam çerezlerini varsayılan olarak kullanırız. Bunun sonucunda yukarıda listelenen alıcılara yapılan bazı açıklamalar, CCPA kapsamında bağlamlar arası davranışsal reklamcılık için Kişisel Bilgilerin "satışı" veya "paylaşımı" sayılabilir. Bu çerezler siz çekilene kadar etkin kalır. Dilediğiniz zaman çekilmek için çerez bildirimindeki çekilme seçeneğini ("Kişisel Verilerimi Satmayın veya Paylaşmayın", gösterildiğinde) kullanın, bildirimi çerez ayarları simgesinden veya bağlantısından yeniden açın ya da tarayıcınızda Global Privacy Control\'ü etkinleştirin.',
			),
			self::CCPA_MODEL_OPT_IN  => array(
				'en'    => 'We **do not sell or share Personal Information** for cross-context behavioral advertising unless you have opted in through the cookie notice. You can withdraw that choice at any time from the cookie settings icon or link, which reopens the cookie notice, or by enabling Global Privacy Control in your browser.',
				'it'    => '**Non vendiamo né condividiamo Informazioni Personali** per pubblicità comportamentale cross-contestuale, salvo che tu abbia dato il tuo consenso (opt-in) tramite l\'avviso sui cookie. Puoi revocare questa scelta in qualsiasi momento dall\'icona o dal link delle impostazioni dei cookie, che riapre l\'avviso, oppure attivando il Global Privacy Control nel tuo browser.',
				'fr'    => 'Nous **ne vendons ni ne partageons d\'Informations Personnelles** à des fins de publicité comportementale intercontextuelle, sauf si vous y avez consenti (opt-in) via le bandeau cookies. Vous pouvez retirer ce choix à tout moment depuis l\'icône ou le lien des paramètres des cookies, qui rouvre le bandeau, ou en activant le Global Privacy Control dans votre navigateur.',
				'de'    => 'Wir **verkaufen oder teilen keine Personal Information** für kontextübergreifende verhaltensbezogene Werbung, es sei denn, Sie haben über den Cookie-Hinweis eingewilligt (Opt-in). Sie können diese Entscheidung jederzeit widerrufen: über das Symbol oder den Link für die Cookie-Einstellungen, der den Cookie-Hinweis erneut öffnet, oder indem Sie Global Privacy Control in Ihrem Browser aktivieren.',
				'es'    => '**No vendemos ni compartimos Información Personal** para publicidad conductual entre contextos a menos que usted haya dado su consentimiento (opt-in) a través del aviso de cookies. Puede retirar esa elección en cualquier momento desde el icono o el enlace de configuración de cookies, que vuelve a abrir el aviso, o activando Global Privacy Control en su navegador.',
				'pt-BR' => '**Não vendemos nem compartilhamos Informações Pessoais** para publicidade comportamental entre contextos, a menos que você tenha consentido (opt-in) por meio do aviso de cookies. Você pode retirar essa escolha a qualquer momento pelo ícone ou pelo link de configurações de cookies, que reabre o aviso, ou ativando o Global Privacy Control no seu navegador.',
				'bg'    => 'Ние **не продаваме и не споделяме Лични данни** за поведенческа реклама в различен контекст, освен ако не сте дали съгласие чрез включване (opt-in) в известието за бисквитки. Можете да оттеглите този избор по всяко време от иконата или връзката за настройки на бисквитките, която отваря отново известието, или като активирате Global Privacy Control във вашия браузър.',
				'cs'    => 'Osobní údaje **neprodáváme ani nesdílíme** za účelem behaviorální reklamy napříč kontexty, pokud jste k tomu v liště souhlasu neudělili souhlas (opt-in). Tuto volbu můžete kdykoli odvolat prostřednictvím ikony nebo odkazu nastavení cookies, které lištu souhlasu znovu otevřou, nebo zapnutím signálu Global Privacy Control ve svém prohlížeči.',
				'nl'    => 'Wij **verkopen of delen geen Personal Information** voor cross-context gedragsadvertenties tenzij u zich daarvoor via de cookiemelding hebt aangemeld. U kunt die keuze op elk moment intrekken via het pictogram of de link voor cookie-instellingen, waarmee u de cookiemelding opnieuw opent, of door Global Privacy Control in uw browser in te schakelen.',
				'hr'    => '**Ne prodajemo niti dijelimo Personal Information** za bihevioralno oglašavanje među kontekstima osim ako ste to izričito odobrili u obavijesti o kolačićima. Taj odabir možete povući u bilo kojem trenutku putem ikone ili poveznice postavki kolačića, koja ponovno otvara obavijest, ili uključivanjem signala Global Privacy Control u svojem pregledniku.',
				'tr'    => 'Çerez bildirimi aracılığıyla açıkça onay vermediğiniz sürece, bağlamlar arası davranışsal reklamcılık için **Kişisel Bilgileri satmayız veya paylaşmayız**. Bu seçimi dilediğiniz zaman çerez bildirimini yeniden açan çerez ayarları simgesinden veya bağlantısından ya da tarayıcınızda Global Privacy Control\'ü etkinleştirerek geri çekebilirsiniz.',
			),
		),
	);

	/**
	 * Object-cache key of the rendered cookie table for one document.
	 *
	 * The table text depends on the jurisdiction as well as the language (the
	 * no-country transfer fallback names the document's regime), so both are
	 * part of the key. Every writer and every invalidation goes through here so
	 * the two can never drift apart again.
	 *
	 * @param string $lang         Policy language.
	 * @param string $jurisdiction Policy jurisdiction.
	 * @return string
	 */
	public static function cookie_list_cache_key( $lang, $jurisdiction ) {
		return 'faz_cookie_policy_list_' . $lang . '_' . $jurisdiction;
	}

	/**
	 * Delete the cookie-table object-cache entries of the given languages, for
	 * every jurisdiction a document can be rendered in.
	 *
	 * @param string[] $languages Policy languages.
	 * @return void
	 */
	public static function delete_cookie_list_cache( array $languages ) {
		foreach ( $languages as $language ) {
			foreach ( Generator::JURISDICTIONS as $jurisdiction ) {
				wp_cache_delete( self::cookie_list_cache_key( $language, $jurisdiction ), 'faz_cookie_policy' );
			}
		}
	}

	/** Invalidate declarations after an administrator changes their visibility. */
	public static function clear_cookie_declaration_cache() {
		// A policy with no translation for the site language is rendered in the
		// jurisdiction's native language, and its cookie table is cached under
		// that language — which need not be one the site has selected.
		$languages = array_unique( array_merge( faz_selected_languages(), array( faz_current_language() ), array_values( Generator::NATIVE_LANG ) ) );
		self::delete_cookie_list_cache( $languages );
		foreach ( $languages as $language ) {
			wp_cache_delete( 'faz_cookie_policy_transfers_' . $language, 'faz_cookie_policy' );
		}
		self::$cookie_list_cache        = array();
		self::$transfer_cache           = array();
		self::$public_cookie_rows_cache = null;
	}

	/**
	 * Public entry point used by the shortcode handler.
	 *
	 * @param array<string,string> $atts Shortcode attributes:
	 *                                   - 'lang' (optional)
	 *                                   - 'jurisdiction' (optional)
	 * @return string HTML (already wp_kses_post'd, safe to echo).
	 */
	public static function render( $atts = array() ) {
		$doc = Document_Registry::get( 'cookie-policy' );
		if ( ! $doc instanceof Document_Config ) {
			// Unreachable while the registry is the hardcoded array it is today,
			// but render() is a shortcode callback: a missing document must
			// degrade to an empty string on a public page, never to a TypeError
			// that takes the whole post down with it.
			return '';
		}
		return self::render_for( $doc, $atts );
	}

	/**
	 * Render one registered document.
	 *
	 * This is render()'s pipeline, with every cookie-policy-specific coordinate
	 * (settings option, template tree, gettext catalogue, mandatory fields,
	 * token builder, wrapper class) read from the document config instead of
	 * being hardcoded. For the cookie policy the two paths are byte-identical —
	 * pinned by tests/unit/test-cookie-policy-golden-render.php.
	 *
	 * @param Document_Config      $doc  Document to render.
	 * @param array<string,string> $atts Shortcode attributes:
	 *                                   - 'lang' (optional)
	 *                                   - 'jurisdiction' (optional)
	 * @return string HTML (already kses'd, safe to echo).
	 */
	public static function render_for( Document_Config $doc, $atts = array() ) {
		$settings = (array) get_option( $doc->option(), array() );

		// Merge a minimal structural baseline so substitution doesn't trip on
		// missing keys when the option is absent. See baseline_defaults() —
		// it deliberately does NOT seed admin_email / blogname into the
		// public-facing fields (those are PII / operational values that must
		// only appear once the admin explicitly saves them). Existing saved
		// values win on key collision.
		$settings = array_replace_recursive( self::baseline_defaults(), $settings );

		// FR-03 step 1: resolve language.
		$lang = self::resolve_lang( $atts, $settings );

		// FR-03 step 2: resolve jurisdiction.
		$jurisdiction = self::resolve_jurisdiction( $atts, $settings, $doc );
		// Validate the jurisdiction that will actually be rendered. A shortcode
		// override changes the legal regime, but it must never bypass that
		// regime's mandatory fields (notably the POPIA operator and Information
		// Officer details).
		//
		// Since 1.34.2 the controller identity is required for every
		// jurisdiction, but that gate belongs to PUBLISHING (REST save, wizard,
		// policy page). At render time only POPIA and KVKK refuse, as before:
		// a GDPR/CCPA/LGPD page already live on an upgraded site keeps
		// rendering for visitors, because blanking it would remove the cookie
		// inventory and the withdrawal instructions on an automatic update.
		// The administrator sees the actionable notice above the document.
		$admin_notice = '';
		if ( $doc->missing_required_settings( $jurisdiction, $settings ) ) {
			if ( in_array( $jurisdiction, array( 'popia-southafrica', 'turkey-kvkk' ), true ) ) {
				return self::incomplete_configuration_notice();
			}
			$admin_notice = self::incomplete_configuration_notice( true );
		}

		// FR-03 step 3: load scaffold.
		$template_path = Generator::resolve_template_path( $jurisdiction, $lang, $doc );
		if ( null === $template_path ) {
			// NFR-03 graceful no-op + admin notice.
			return self::no_template_notice( $jurisdiction, $lang );
		}
		// No error-suppression on the read: the `null === $template_path`
		// guard above already excludes the "no template" case, and an I/O
		// failure here (permissions, disk full, deleted file mid-request)
		// is a real problem the operator should see in their debug log
		// rather than silently degrade to the empty-string branch.
		// The empty-result branch below still handles a legitimate empty
		// template file.
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- reading a plugin-shipped Markdown template, not user content.
		$raw_scaffold = (string) file_get_contents( $template_path );
		if ( '' === $raw_scaffold ) {
			return self::no_template_notice( $jurisdiction, $lang );
		}
		// Apply gettext and admin overrides using the requested language first so
		// languages without a bundled .md file still receive installed .mo
		// translations and matching override anchors.
		//
		// A jurisdiction that deliberately bundles only some languages (KVKK:
		// Turkish and English) renders as one document: if neither gettext nor
		// overrides changed the fallback template, $lang becomes the language of
		// that template, so the date line, cookie table, disclaimer and
		// <article lang> match the text visitors actually read. The other
		// jurisdictions keep the requested language, as before 1.41.0: there the
		// cookie table carries the descriptions, categories and durations the
		// administrator has in that language (Slovak, #332), and an update must
		// not turn a published table into English.
		$scaffold = Template_Translations::apply( $jurisdiction, $lang, $raw_scaffold, $doc );
		$scaffold = Section_Overrides::apply( $jurisdiction, $lang, $scaffold, $settings );
		$resolved_lang = basename( $template_path, '.md' );
		if ( isset( Generator::JURISDICTION_LANGUAGES[ $jurisdiction ] ) && '' !== $resolved_lang && $resolved_lang !== $lang && $scaffold === $raw_scaffold ) {
			$lang = $resolved_lang;
		}

		// FR-03 step 5: build data.
		$data = $doc->build_data( $settings, $jurisdiction, $lang );

		// With no controller name saved, the opening sentence names the
		// controller with a neutral formula instead of an empty bold value, so
		// the sentence — and the law it cites — stays in the document. Done on
		// the scaffold, so the version hash follows the text visitors read.
		$scaffold = self::name_unnamed_controller(
			$scaffold,
			$lang,
			isset( $data['COMPANY_NAME'] ) && is_scalar( $data['COMPANY_NAME'] ) ? (string) $data['COMPANY_NAME'] : ''
		);

		// FR-03 step 6+7: substitute + convert.
		//
		// HTML-valued tokens (COOKIE_CATEGORIES, THIRD_PARTY_SERVICES) MUST NOT
		// flow through markdown_to_html(): the line-based parser only preserves
		// a narrow allowlist of OPENING tags, so closing tags (`</dt>`, `</dd>`)
		// and inline tags (`<small>`, `<strong>`) would be wrapped in spurious
		// `<p>` blocks and produce invalid nesting like `<p><small>…</small></dt></p>`.
		// Two-pass strategy: substitute HTML tokens with single-line sentinels
		// (plain text — markdown is happy), run markdown, then swap each
		// sentinel back for the real HTML. Standalone-line sentinels get the
		// surrounding `<p>` wrapper stripped so the injected block sits at the
		// right nesting level.
		$html_tokens   = array_intersect_key( $data, array_flip( $doc->html_tokens() ) );
		// Valid email local parts can contain Markdown characters (* and `).
		// Protect non-empty addresses without hiding genuinely missing values.
		foreach ( array( 'COMPANY_EMAIL', 'DPO_EMAIL' ) as $email_token ) {
			if ( isset( $data[ $email_token ] ) && is_string( $data[ $email_token ] ) && '' !== $data[ $email_token ] ) {
				$html_tokens[ $email_token ] = $data[ $email_token ];
			}
		}
		$data_for_md   = $data;
		// Normalize the default self-link while hashing the rendered body.
		// The real URL is restored after sanitizing and still goes into the
		// separate policy version hash.
		$self_url = $data['COOKIE_POLICY_URL'] ?? '';
		$normalise_self_url = is_string( $self_url ) && '' !== $self_url
			&& false !== strpos( $scaffold, '{{COOKIE_POLICY_URL}}' )
			&& esc_url( self::current_url() ) === $self_url;
		if ( $normalise_self_url ) {
			$data_for_md['COOKIE_POLICY_URL'] = self::POLICY_URL_PLACEHOLDER;
		}
		foreach ( array_keys( $html_tokens ) as $token_name ) {
			$data_for_md[ $token_name ] = Generator::html_token_sentinel( $token_name );
		}

		// Defensive: strip any literal occurrence of the sentinel strings
		// from the HTML values themselves before substitution. The sentinel
		// format (`__FAZ_HTML_TOKEN_*__`, double-underscores + all caps) is
		// exotic enough to make real collisions vanishingly rare, but a DB
		// row containing the literal sentinel as a cookie name or description
		// would cause the post-markdown str_replace pass to double-insert.
		// O(N) prefix scan over a handful of cookie rows — negligible cost.
		foreach ( $html_tokens as $token_name => $html_value ) {
			$s = Generator::html_token_sentinel( $token_name );
			if ( is_string( $html_value ) && false !== strpos( $html_value, $s ) ) {
				$html_tokens[ $token_name ] = str_replace( $s, '', $html_value );
			}
		}

		$markdown = Generator::substitute( $scaffold, $data_for_md );
		// 1.16.2 — drop list lines whose only content is a bold label and a
		// now-empty placeholder. Templates carry rows like
		// `- **Register / USt-ID:** {{COMPANY_REGISTRY}}` or
		// `- **DPO:** {{DPO_NAME}} — {{DPO_EMAIL}}`; when the admin leaves
		// those fields blank the substitution result is an orphan label with
		// trailing whitespace/em-dashes/commas, visually broken on the public
		// policy page. Reported by Gooloo on 1.16.1.
		$markdown = self::strip_empty_label_lines( $markdown );
		// Same defect in running prose: `contact us at **{{COMPANY_EMAIL}}**`
		// printed `contact us at ****` to visitors when the contact was not
		// saved yet. A sentence that exists only to give that value is dropped;
		// the controller name never reaches this step empty, because
		// name_unnamed_controller() already replaced it. The administrator
		// still gets the incomplete-configuration notice.
		$markdown = self::strip_empty_value_sentences( $markdown );
		// Same class of defect for inline links: an empty URL placeholder
		// would otherwise leave literal `[label]()` markdown in the output
		// (markdown_to_html only builds an anchor when the URL is non-empty).
		$markdown = self::strip_empty_markdown_links( $markdown );
		// By default drop the scaffold's leading H1 ("# Cookie Policy") so the
		// rendered policy does not duplicate the WordPress page title it is
		// usually placed inside. `show_title="true"` keeps it. The policy stays
		// self-referential either way — the intro paragraph names itself.
		$show_title = self::should_show_title( $atts );
		if ( ! $show_title ) {
			$markdown = self::strip_leading_h1( $markdown );
		}
		$html     = Generator::markdown_to_html( $markdown );

		foreach ( $html_tokens as $token_name => $html_value ) {
			$sentinel = Generator::html_token_sentinel( $token_name );
			// Standalone-line case: markdown wrapped the sentinel in `<p>…</p>`.
			// Strip the wrapper so the block-level HTML isn't nested inside <p>.
			// preg_replace_callback, not preg_replace: the replacement is HTML an
			// operator's URL can end up in (a policy link such as
			// `…/privacy?ref=$1`), and preg_replace() would read `$1` as a
			// back-reference and drop it. The callback inserts it literally.
			$literal = (string) $html_value;
			$html    = (string) preg_replace_callback(
				'/<p>\s*' . preg_quote( $sentinel, '/' ) . '\s*<\/p>/',
				static function () use ( $literal ) {
					return $literal;
				},
				$html
			);
			// Inline-case fallback: sentinel sat mid-paragraph. Replace in place;
			// the surrounding <p> stays. HTML-block tokens are conventionally
			// standalone so this branch is defensive — covered by tests.
			$html = str_replace( $sentinel, (string) $html_value, $html );
		}

		// International data transfers section — appended just before the
		// disclaimer and gated on >=1 flagged cookie, so a site with no flagged
		// transfer renders byte-identically to a pre-feature install. Framed in
		// the transfer regime of THIS document's jurisdiction (see the method).
		$html .= self::international_transfers_section( $lang, $jurisdiction );

		// Disclaimer block. Admin-configurable since 1.16.2: visibility
		// + text are stored in the `disclaimer` sub-array of the
		// faz_cookie_policy_data option. Default behaviour remains
		// "show the standard FAZ disclaimer" so existing installs keep
		// the same rendered output until they edit the field.
		$html .= self::disclaimer( $jurisdiction, $lang, $data, $settings );

		// FR-07: compute the policy version hash. Exposed in <head> (if
		// wp_head hasn't fired) AND as a data-faz-policy-version attribute
		// on the article wrapper (HTML5-clean, always survives).
		$policy_version = self::register_version_meta( $template_path, $data, $scaffold );

		// Wrap in <article> per NFR-02-X accessibility.
		$wrapper_open  = '<article class="' . esc_attr( $doc->wrapper_class() ) . '" lang="' . esc_attr( $lang )
			. '" data-jurisdiction="' . esc_attr( $jurisdiction )
			. '" data-faz-policy-version="' . esc_attr( $policy_version ) . '">';
		$wrapper_close = '</article>';

		// NFR-02-XI: sanitize the body content via kses. We CANNOT use plain
		// wp_kses_post() here: `aria-level` is NOT in WordPress's default
		// 'post' allowlist, so wp_kses_post strips it while keeping
		// role="heading" — leaving the category-name spans as headings with no
		// level, an axe-critical WCAG 4.1.2 / 1.3.1 failure. Extend the 'post'
		// allowlist with ONLY role + aria-level (no broadening of style/data-*)
		// so the ARIA heading semantics survive the sanitization pass. The
		// wrapper is emitted by trusted code and bypasses kses.
		$allowed = wp_kses_allowed_html( 'post' );
		foreach ( $allowed as $tag => $attrs ) {
			if ( is_array( $attrs ) ) {
				$allowed[ $tag ]['role']       = true;
				$allowed[ $tag ]['aria-level'] = true;
			}
		}
		$html = wp_kses( $html, $allowed );
		if ( false !== strpos( $html, self::POLICY_DATE_PLACEHOLDER ) ) {
			$variant = $doc->option() . '|' . $jurisdiction . '|' . $lang . ( $show_title ? '|title' : '' );
			$since   = self::content_changed_at( $variant, hash( 'sha256', $html ) );
			$html    = str_replace( self::POLICY_DATE_PLACEHOLDER, esc_html( self::format_date( $lang, $since ) ), $html );
		}
		if ( $normalise_self_url ) {
			$html = str_replace( self::POLICY_URL_PLACEHOLDER, $self_url, $html );
		}
		// Encoded after the policy-version hash, which therefore never sees it.
		if ( $settings['obfuscate_emails'] ?? true ) {
			$html = Email_Obfuscation::apply(
				$html,
				array(
					self::scalar_string( $settings['company']['email'] ?? '' ),
					self::scalar_string( $settings['dpo']['email'] ?? '' ),
				)
			);
		}
		return $admin_notice . $wrapper_open . $html . $wrapper_close;
	}

	/**
	 * Baseline defaults the public shortcode falls back to on a fresh install.
	 *
	 * This is a PUBLIC-FACING safety floor for `[faz_cookie_policy_complete]`, NOT a
	 * UX prefill. It is distinct from `Cookie_Policy_Api::default_settings()`,
	 * which prefills the admin form (that runs admin-side, behind auth, where
	 * exposing `blogname` / `admin_email` to the operator is fine).
	 *
	 * Anything seeded here will surface in the rendered public policy without
	 * any admin Save — so we deliberately do NOT seed
	 * `get_option( 'admin_email' )` or `get_option( 'blogname' )` here. The
	 * admin email in particular is PII (often a real person's mailbox) and
	 * must not be published as the controller contact until the operator
	 * explicitly confirms it via the Cookie Policy admin form.
	 *
	 * Keep this minimal — only the structural keys the renderer needs to walk
	 * (jurisdiction, retention_months, empty company/dpo arrays, etc.) so
	 * substitution doesn't trip on missing keys. Real values must come from
	 * the saved `faz_cookie_policy_data` option.
	 *
	 * @return array
	 */
	private static function baseline_defaults() {
		return array(
			'jurisdiction'         => 'gdpr-strict',
			'company'              => array(
				'name'           => '',
				'address'        => '',
				'email'          => '',
				'registry'       => '',
				'representative' => '',
			),
			'dpo'                  => array(
				'name'    => '',
				'email'   => '',
				'address' => '',
			),
			'retention_months'     => 12,
			'privacy_policy_url'   => '',
			'third_party_services' => array(),
			'section_overrides'    => array(),
		);
	}

	/**
	 * Resolve effective language. Honour explicit attr > admin default > get_locale.
	 *
	 * @param array $atts
	 * @param array $settings
	 * @return string
	 */
	private static function resolve_lang( array $atts, array $settings ) {
		// Explicit shortcode attr.
		if ( ! empty( $atts['lang'] ) && self::is_supported_lang( $atts['lang'] ) ) {
			return self::normalize_lang( $atts['lang'] );
		}
		// Admin default for this page (less common — usually we follow visitor locale).
		if ( ! empty( $settings['default_lang'] ) && self::is_supported_lang( $settings['default_lang'] ) ) {
			return self::normalize_lang( $settings['default_lang'] );
		}
		// WordPress get_locale → first 2 chars (en_US → en, it_IT → it, pt_BR → pt-BR).
		$wp_locale = function_exists( 'get_locale' ) ? (string) get_locale() : 'en';
		$candidate = self::wp_locale_to_template_lang( $wp_locale );
		if ( self::is_supported_lang( $candidate ) ) {
			return $candidate;
		}
		return 'en';
	}

	/**
	 * Resolve effective jurisdiction. Explicit > admin default > first supported.
	 *
	 * The final fallback is the document's FIRST declared jurisdiction — for the
	 * cookie policy that is 'gdpr-strict', the same value this method returned
	 * when it was hardcoded.
	 *
	 * @param array           $atts
	 * @param array           $settings
	 * @param Document_Config $doc Document being rendered.
	 * @return string
	 */
	private static function resolve_jurisdiction( array $atts, array $settings, Document_Config $doc ) {
		$jurisdictions = $doc->jurisdictions();
		if ( ! empty( $atts['jurisdiction'] ) && in_array( $atts['jurisdiction'], $jurisdictions, true ) ) {
			return (string) $atts['jurisdiction'];
		}
		if ( ! empty( $settings['jurisdiction'] ) && in_array( $settings['jurisdiction'], $jurisdictions, true ) ) {
			return (string) $settings['jurisdiction'];
		}
		return (string) $jurisdictions[0];
	}

	/**
	 * Build the substitution-data array.
	 *
	 * Internal API: public only because Document_Registry registers it as the
	 * cookie policy's `data_builder` callable, which PHP cannot invoke on a
	 * private method from outside the class. Not part of the plugin's public
	 * surface — call it through Document_Config::build_data().
	 *
	 * @param array  $settings    Admin form payload.
	 * @param string $jurisdiction
	 * @param string $lang
	 * @return array<string,string>
	 */
	public static function build_data( array $settings, $jurisdiction, $lang ) {
		$company = (array) ( $settings['company'] ?? array() );
		$dpo     = (array) ( $settings['dpo'] ?? array() );

		$data = array(
			'COMPANY_NAME'           => esc_html( self::scalar_string( $company['name'] ?? '' ) ),
			'COMPANY_ADDRESS'        => esc_html( self::scalar_string( $company['address'] ?? '' ) ),
			'COMPANY_EMAIL'          => esc_html( self::scalar_string( $company['email'] ?? '' ) ),
			'COMPANY_REGISTRY'       => esc_html( self::scalar_string( $company['registry'] ?? '' ) ),
			'DPO_EMAIL'              => esc_html( self::scalar_string( $dpo['email'] ?? '' ) ),
			'DPO_NAME'               => esc_html( self::scalar_string( $dpo['name'] ?? '' ) ),
			'COOKIE_CATEGORIES'      => self::build_cookie_list_html( $lang, $jurisdiction ),
			'THIRD_PARTY_SERVICES'   => self::build_services_list( $settings, $lang ),
			'LAST_UPDATED_DATE'      => self::POLICY_DATE_PLACEHOLDER,
			'COOKIE_POLICY_URL'      => esc_url( self::current_url() ),
			'PRIVACY_POLICY_URL'     => esc_url( self::privacy_policy_url( $settings ) ),
			'RETENTION_PERIOD'       => esc_html( self::format_retention( $settings, $lang ) ),
			'JURISDICTION_NAME'      => esc_html( self::jurisdiction_display_name( $jurisdiction, $lang ) ),
			'LANGUAGE_NAME'          => esc_html( self::language_display_name( $lang, $lang ) ),
			'OFFICIAL_RESOURCES_URL' => esc_url( self::official_resources_url( $jurisdiction ) ),
		);

		$representative = self::scalar_string( $company['representative'] ?? '' );
		if ( 'turkey-kvkk' === $jurisdiction || '' !== $representative ) {
			$data['COMPANY_REPRESENTATIVE'] = esc_html( $representative );
		}

		// FR-07 accountability: fold a compact fingerprint of the flagged
		// third-country-transfer data into the substitution data so the policy
		// version hash bumps whenever a disclosure is added/edited/removed. Added
		// ONLY when at least one cookie is flagged, so installs with no flag keep
		// a byte-identical $data (and hash) — default-OFF is preserved.
		$transfer_rows = self::collect_transfer_disclosures( $lang );
		if ( ! empty( $transfer_rows ) ) {
			$data['INTERNATIONAL_TRANSFERS_FP'] = sha1( (string) wp_json_encode( $transfer_rows ) );
		}

		// The consent-record period is the consent log's own purge window
		// (faz_settings.consent_logs.retention, read by
		// Activator::run_retention_cleanup()), never the policy's declared
		// fallback: two settings on two screens must not be published as one
		// figure. Only the scaffolds that state it carry the key, so a policy
		// whose text does not mention the consent log keeps an unchanged version
		// hash when the purge window moves.
		if ( in_array( $jurisdiction, self::CONSENT_RECORD_RETENTION_JURISDICTIONS, true ) ) {
			$data['CONSENT_RECORD_RETENTION'] = esc_html( self::format_months( self::consent_log_retention_months(), $lang ) );
		}

		// Jurisdiction-specific official body refs.
		$data['EDPB_CONTACT']    = ( 'gdpr-strict' === $jurisdiction ) ? 'edpb@edpb.europa.eu' : '';
		$data['CA_PIPC_CONTACT'] = ( 'ccpa-california' === $jurisdiction ) ? 'cppa@cppa.ca.gov' : '';
		$data['ANPD_CONTACT']    = ( 'lgpd-brazil' === $jurisdiction ) ? 'comunicacao@anpd.gov.br' : '';
		$data['INFOREG_CONTACT'] = ( 'popia-southafrica' === $jurisdiction ) ? 'POPIAComplaints@inforegulator.org.za' : '';

		// The California notice states whether analytics and advertising wait
		// for a choice or run until an opt-out, and that depends on the banner,
		// not on the notice. Only that scaffold carries the three tokens, and
		// only its data gets the keys: every other jurisdiction keeps a
		// byte-identical $data, and therefore its policy version hash. The
		// values are part of the hash on purpose: a site that moves from an
		// opt-in banner to an opt-out one has changed what its notice says.
		if ( 'ccpa-california' === $jurisdiction ) {
			$data = array_merge( $data, self::ccpa_mode_tokens( $lang, self::ccpa_consent_model( $settings ) ) );
		}

		/**
		 * Filter the data array passed to the template substitution.
		 *
		 * Use this to inject site-specific placeholders or override defaults.
		 * LAST_UPDATED_DATE defaults to an internal placeholder. Replace it
		 * with a formatted date to override the automatic date.
		 * Returned values are NOT auto-escaped — the renderer wp_kses_post's
		 * the whole output, so safe HTML is allowed.
		 *
		 * @since 1.16.0
		 * @param array  $data         Token name → value map.
		 * @param string $jurisdiction Effective jurisdiction.
		 * @param string $lang         Effective language.
		 * @param array  $settings     Admin settings raw.
		 */
		return (array) apply_filters( 'faz_cookie_policy_data', $data, $jurisdiction, $lang, $settings );
	}

	/**
	 * Which consent model the California notice has to describe on this site.
	 *
	 * The frontend holds nothing back before a choice only where the banner's
	 * law is `ccpa` (Frontend::compute_blocked_categories()); under every other
	 * law it blocks every non-necessary category until consent, which covers
	 * the "GDPR + US" banner (law `gdpr` with the Do Not Sell control on). So
	 * the model is read from the banner the frontend itself picks, through the
	 * same Controller call: the default active banner, and the one a visitor
	 * from the United States is served when banners are targeted by country.
	 *
	 * The answer is "opt-in" only when everything says so. A notice that
	 * promises "we do not sell or share" while advertising runs by default is
	 * a misrepresentation; one that discloses a sale the site does not make is
	 * merely cautious. So opt-out is what the notice says when either banner
	 * is a `ccpa` one, when no banner can be resolved, and when geo-targeting
	 * is on, because the California ruleset then grants analytics and
	 * marketing to a Californian whatever the banner's law is.
	 *
	 * @since 1.41.0
	 * @param array $settings Cookie Policy settings, passed to the filter.
	 * @return string self::CCPA_MODEL_OPT_OUT or self::CCPA_MODEL_OPT_IN.
	 */
	public static function ccpa_consent_model( array $settings = array() ) {
		$model = self::CCPA_MODEL_OPT_OUT;
		try {
			$controller_class = 'FazCookie\\Admin\\Modules\\Banners\\Includes\\Controller';
			$geo_class        = 'FazCookie\\Frontend\\Includes\\Geo_Runtime';
			$geo_targeting    = class_exists( $geo_class ) && $geo_class::is_enabled();
			if ( ! $geo_targeting && class_exists( $controller_class ) ) {
				$controller = $controller_class::get_instance();
				if (
					self::banner_waits_for_consent( $controller->get_active_banner() )
					&& self::banner_waits_for_consent( $controller->get_active_banner_for_country( 'US' ) )
				) {
					$model = self::CCPA_MODEL_OPT_IN;
				}
			}
		} catch ( \Throwable $e ) {
			$model = self::CCPA_MODEL_OPT_OUT;
		}

		/**
		 * Filter the consent model the California notice describes.
		 *
		 * For a site whose banner is not the one deciding (a custom blocking
		 * layer, a banner served by another system). Any value other than
		 * 'opt-in' is read as 'opt-out'.
		 *
		 * @since 1.41.0
		 * @param string $model    'opt-out' or 'opt-in'.
		 * @param array  $settings Cookie Policy settings.
		 */
		$model = apply_filters( 'faz_cookie_policy_ccpa_consent_model', $model, $settings );
		return self::CCPA_MODEL_OPT_IN === $model ? self::CCPA_MODEL_OPT_IN : self::CCPA_MODEL_OPT_OUT;
	}

	/**
	 * Whether a resolved banner blocks every non-necessary category until the
	 * visitor consents: any law but `ccpa`, read the way the frontend reads it.
	 *
	 * @param mixed $banner Banner object, or false when none resolved.
	 * @return bool False when the banner or its law cannot be read.
	 */
	private static function banner_waits_for_consent( $banner ) {
		if ( ! is_object( $banner ) || ! method_exists( $banner, 'get_law' ) ) {
			return false;
		}
		$law = $banner->get_law();
		return is_string( $law ) && '' !== $law && 'ccpa' !== $law;
	}

	/**
	 * The California notice's model-dependent sentences, in the policy language.
	 *
	 * @param string $lang  Policy language.
	 * @param string $model self::CCPA_MODEL_OPT_OUT or self::CCPA_MODEL_OPT_IN.
	 * @return array<string,string> Token name => escaped Markdown.
	 */
	private static function ccpa_mode_tokens( $lang, $model ) {
		$model      = self::CCPA_MODEL_OPT_IN === $model ? self::CCPA_MODEL_OPT_IN : self::CCPA_MODEL_OPT_OUT;
		$switched   = self::switch_to_policy_locale( $lang );
		$active     = self::policy_locale_active( $lang );
		$translated = self::ccpa_mode_strings( $model );
		self::restore_policy_locale( $switched );

		$tokens = array();
		foreach ( self::CCPA_MODE_LABELS as $token => $by_model ) {
			$bundled          = $by_model[ $model ];
			$tokens[ $token ] = esc_html(
				self::policy_label( $lang, $bundled['en'], $translated[ $token ] ?? '', $active, $bundled )
			);
		}
		return $tokens;
	}

	/**
	 * gettext lookups for the model-dependent sentences, under the locale in
	 * force. The msgids are the `en` entries of CCPA_MODE_LABELS; they are
	 * spelled out here because the POT extractor only reads literals.
	 *
	 * @param string $model self::CCPA_MODEL_OPT_OUT or self::CCPA_MODEL_OPT_IN.
	 * @return array<string,string> Token name => translation (or the msgid).
	 */
	private static function ccpa_mode_strings( $model ) {
		if ( self::CCPA_MODEL_OPT_IN === $model ) {
			return array(
				/* translators: California (CCPA/CPRA) cookie policy, list of purposes. Used when the banner blocks analytics until the visitor consents. Markdown: keep it on one line. */
				'CCPA_ANALYTICS_PURPOSE'      => __( 'Conduct analytics with your consent', 'faz-cookie-manager' ),
				/* translators: California (CCPA/CPRA) cookie policy, list of purposes. Used when the banner blocks advertising until the visitor consents. Markdown: keep the ** markers around the emphasised words. */
				'CCPA_ADVERTISING_PURPOSE'    => __( 'Personalize advertising **only with your opt-in consent**', 'faz-cookie-manager' ),
				/* translators: California (CCPA/CPRA) cookie policy, statement on the sale or sharing of personal information. Used when the banner blocks everything until the visitor consents, so the site sells or shares nothing by default. "Sell" and "share" are the CCPA's defined terms. Markdown: keep the ** markers around the emphasised words. */
				'CCPA_SALE_SHARING_STATEMENT' => __( 'We **do not sell or share Personal Information** for cross-context behavioral advertising unless you have opted in through the cookie notice. You can withdraw that choice at any time from the cookie settings icon or link, which reopens the cookie notice, or by enabling Global Privacy Control in your browser.', 'faz-cookie-manager' ),
			);
		}
		return array(
			/* translators: California (CCPA/CPRA) cookie policy, list of purposes. Used when the banner is an opt-out notice, so analytics cookies run before any choice. Markdown: keep it on one line. */
			'CCPA_ANALYTICS_PURPOSE'      => __( 'Conduct analytics (analytics cookies are active by default)', 'faz-cookie-manager' ),
			/* translators: California (CCPA/CPRA) cookie policy, list of purposes. Used when the banner is an opt-out notice, so advertising cookies run until the visitor opts out. Markdown: keep the ** markers around the emphasised words. */
			'CCPA_ADVERTISING_PURPOSE'    => __( 'Personalize advertising (advertising cookies are active by default, **until you opt out**)', 'faz-cookie-manager' ),
			/* translators: California (CCPA/CPRA) cookie policy, statement on the sale or sharing of personal information. Used when the banner is an opt-out notice: analytics and advertising run by default and stop only on an opt-out. "Sale" and "sharing" are the CCPA's defined terms. The quoted "Do Not Sell or Share My Personal Information" is the label of the banner button, which not every banner shows: use the label your translation of the banner shows. */
			'CCPA_SALE_SHARING_STATEMENT' => __( 'We use analytics and advertising cookies by default. Some of the resulting disclosures to the recipients listed above may be a "sale" or "sharing" of Personal Information for cross-context behavioral advertising under the CCPA. These cookies remain active until you opt out. To opt out at any time, use the opt-out control in the cookie notice ("Do Not Sell or Share My Personal Information", where shown), reopen the notice from the cookie settings icon or link, or enable Global Privacy Control in your browser.', 'faz-cookie-manager' ),
		);
	}

	/**
	 * Convert option data to a string without triggering array/object coercion
	 * warnings when an option was written outside the REST schema.
	 *
	 * @param mixed $value Option value.
	 * @return string
	 */
	private static function scalar_string( $value ) {
		return is_scalar( $value ) ? (string) $value : '';
	}

	/**
	 * Build the cookie list HTML (FR-06). Pulled from wp_faz_cookies +
	 * wp_faz_cookie_categories, cached 5 min.
	 *
	 * The cache key carries BOTH the language and the jurisdiction: the only
	 * jurisdiction-dependent text in the table is the no-country transfer
	 * fallback ("outside the EU/EEA" / "outside Brazil" / …), but two documents
	 * rendered on one request (or within the 5-minute object-cache window) must
	 * never be served each other's labels.
	 *
	 * @param string $lang         For category-name translation when available.
	 * @param string $jurisdiction Effective jurisdiction of the document the
	 *                             table is embedded in; decides the wording of
	 *                             the no-country transfer fallback. Defaults to
	 *                             gdpr-strict, the historical behaviour.
	 * @return string HTML <ul>/<dl> markup.
	 */
	private static function build_cookie_list_html( $lang, $jurisdiction = 'gdpr-strict' ) {
		$jurisdiction = is_string( $jurisdiction ) && '' !== $jurisdiction ? $jurisdiction : 'gdpr-strict';
		$cache_key    = self::cookie_list_cache_key( $lang, $jurisdiction );
		if ( isset( self::$cookie_list_cache[ $cache_key ] ) ) {
			return self::$cookie_list_cache[ $cache_key ];
		}
		$cached = wp_cache_get( $cache_key, 'faz_cookie_policy' );
		if ( false !== $cached && is_string( $cached ) ) {
			self::$cookie_list_cache[ $cache_key ] = $cached;
			return $cached;
		}

		$rows = self::load_public_cookie_rows();

		if ( empty( $rows ) ) {
			// Say so, in the policy language: an empty string left the
			// "Cookies used" heading standing over nothing, next to a services
			// section that does say "None declared.".
			$html = '<p>' . self::no_cookies_declared_label( $lang ) . '</p>';
		} else {
			$grouped = array();
			foreach ( $rows as $row ) {
				// Categories' `name` and `description` columns store i18n
				// JSON objects shaped like {"en":"Functional","it":"Funzionale"}
				// — same shape as cookies' `description` / `duration` columns
				// (the legacy [faz_cookie_table] decodes them via
				// localize_category_name() in includes/class-cookie-table-shortcode.php).
				// We must decode here too, otherwise the rendered policy
				// shows literal JSON like <h3>{"en":"Functional"}</h3>
				// (reported by James in the wp.org support thread
				// "Performance Impact???" on 1.16.0). Use $lang as the
				// preferred key, fall back to 'en' then first non-empty.
				$cat = self::decode_i18n_text( $row['category_name'] ?? '', $lang ) ?: 'Uncategorized';
				$grouped[ $cat ][] = $row;
			}

			// Every fixed gettext label of the table — the four column headings,
			// the "N cookies" counter and the two transfer labels — is resolved
			// in the POLICY language, under one locale switch. The body, the
			// category names, the date and the disclaimer already follow $lang;
			// until 1.34.2 the headings alone went through esc_html__() against
			// the ambient request locale, so an Italian policy on an en_US site
			// ([faz_cookie_policy_complete lang="it"], the admin default
			// language, the preview endpoint) carried English headings over an
			// Italian table. switch_to_policy_locale() is a no-op when the
			// ambient locale already matches (WPML/Polylang per-page), so the
			// common case stays byte-identical. The English msgid is still what
			// an untranslated site gets.
			$switched     = self::switch_to_policy_locale( $lang );
			$col_cookie   = esc_html__( 'Cookie', 'faz-cookie-manager' );
			$col_domain   = esc_html__( 'Domain', 'faz-cookie-manager' );
			$col_duration = esc_html__( 'Duration', 'faz-cookie-manager' );
			$col_desc     = esc_html__( 'Description', 'faz-cookie-manager' );
			$cookies_lbl  = esc_html__( 'cookies', 'faz-cookie-manager' );
			/* translators: %s: recipient country name. */
			$transfer_to_fmt  = esc_html__( 'Transfers personal data to: %s', 'faz-cookie-manager' );
			$transfer_outside = self::transfer_outside_label( $jurisdiction, true );
			$policy_link_lbl  = esc_html__( 'Read the provider\'s privacy policy', 'faz-cookie-manager' );
			// Web Storage rows (localStorage / sessionStorage keys the scan
			// found) are declared in the same table, labelled so the policy
			// does not present a storage key as a cookie.
			$storage_lbls     = array(
				'local'   => esc_html__( 'Local storage', 'faz-cookie-manager' ),
				'session' => esc_html__( 'Session storage', 'faz-cookie-manager' ),
			);
			self::restore_policy_locale( $switched );

			$parts = array();
			foreach ( $grouped as $cat_name => $items ) {
				$cookie_count = count( $items );
				$parts[]      = '<section class="faz-cookie-policy-category">';
				// HTML5 <details> gives a native, JS-free accordion. The
				// <summary> doubles as the category heading; we keep an
				// inner <h3> for outline/accessibility tools that walk
				// heading levels. Setting `open` on the first category
				// only would require state we don't have here, so leave
				// all collapsed by default — visitors expand the ones
				// they care about. Reported by Gooloo on 1.16.x: the
				// previous flat <dl> layout (1.16.0/1.16.1) produced a
				// 700+ line wall of definition-list pairs that buried
				// the policy text below it.
				$parts[] = '<details class="faz-cookie-policy-details">';
				$parts[] = '<summary class="faz-cookie-policy-summary">';
				// Use <span role="heading" aria-level="3"> instead of an
				// actual <h3> so the category name does NOT trigger the
				// block-level layout reset that every WordPress block
				// theme (twentytwentyfive, twentytwentyfour) applies to
				// headings inside .entry-content. Inline span keeps the
				// chevron + name + count on one line; the role/aria-level
				// pair restores the heading semantics for screen readers
				// and document-outline tools.
				$parts[] = '<span class="faz-cookie-policy-category-name" role="heading" aria-level="3">' . esc_html( $cat_name ) . '</span>';
				$parts[] = '<span class="faz-cookie-policy-count">' . esc_html( (string) $cookie_count ) . ' ' . $cookies_lbl . '</span>';
				$parts[] = '</summary>';
				$parts[] = '<div class="faz-cookie-policy-details-body">';
				$cat_desc = self::decode_i18n_text( $items[0]['category_description'] ?? '', $lang );
				if ( '' !== $cat_desc ) {
					// Category description may contain HTML (admin sometimes
					// stores <p>…</p> inside the JSON value); wp_kses_post at
					// the renderer boundary will filter it. Use wp_kses_post
					// here too so well-formed HTML survives without escaping.
					$parts[] = wp_kses_post( $cat_desc );
				}
				$parts[] = '<table class="faz-cookie-policy-table">';
				$parts[] = '<thead><tr>'
					. '<th scope="col">' . $col_cookie . '</th>'
					. '<th scope="col">' . $col_domain . '</th>'
					. '<th scope="col">' . $col_duration . '</th>'
					. '<th scope="col">' . $col_desc . '</th>'
					. '</tr></thead>';
				$parts[] = '<tbody>';
				foreach ( $items as $row ) {
					// Cookie `name` and `domain` are plain identifiers (not
					// translated). Cookie `duration` and `description` ARE
					// i18n JSON objects on the same schema as categories.
					$name     = (string) ( $row['cookie_name'] ?? '' );
					$domain   = (string) ( $row['cookie_domain'] ?? '' );
					$duration = self::decode_cookie_i18n_text( $row['cookie_duration'] ?? '', $lang, $name, 'duration', $domain );
					$desc     = self::decode_cookie_i18n_text( $row['cookie_description'] ?? '', $lang, $name, 'description', $domain );
					$parts[]  = '<tr>';
					$storage  = self::decode_storage_meta( $row['cookie_meta'] ?? '' );
					$kind_lbl = isset( $storage_lbls[ $storage ] ) ? ' <small class="faz-cookie-policy-storage">' . $storage_lbls[ $storage ] . '</small>' : '';
					$parts[]  = '<td data-label="' . $col_cookie . '"><code>' . esc_html( $name ) . '</code>' . $kind_lbl . '</td>';
					$parts[]  = '<td data-label="' . $col_domain . '">' . ( '' !== $domain ? esc_html( $domain ) : '&mdash;' ) . '</td>';
					$parts[]  = '<td data-label="' . $col_duration . '">' . ( '' !== $duration ? esc_html( $duration ) : '&mdash;' ) . '</td>';
					// Cookie description may contain HTML inside the JSON value.
					$desc_cell = wp_kses_post( $desc );
					// Third-country per-row indicator. Neutral, purely transparency:
					// names the recipient country (or, when none is named, the
					// "outside <this jurisdiction's territory>" line) so the row is
					// self-explanatory; the dedicated section below carries the
					// regime framing of the document's jurisdiction.
					$transfer = self::decode_transfer_meta( $row['cookie_meta'] ?? '' );
					if ( ! empty( $transfer['enabled'] ) ) {
						$t_country = self::resolve_i18n_array( $transfer['countries'], $lang );
						$indicator = ( '' !== $t_country )
							? sprintf( $transfer_to_fmt, esc_html( $t_country ) )
							: $transfer_outside;
						$desc_cell .= '<small class="faz-cookie-policy-transfer">' . $indicator . '</small>';
					}
					// Provider privacy-policy link (#360): same per-row contract as
					// the banner and the legacy table — only when the operator set
					// an absolute http(s) URL; new tab, no opener, no referrer.
					$policy_url = self::decode_policy_url_meta( $row['cookie_meta'] ?? '' );
					if ( '' !== $policy_url ) {
						$desc_cell .= '<small class="faz-cookie-policy-link-wrap"><a class="faz-audit-policy-link" href="' . esc_url( $policy_url ) . '" target="_blank" rel="noopener noreferrer">' . $policy_link_lbl . '</a></small>';
					}
					$parts[]  = '<td data-label="' . $col_desc . '">' . $desc_cell . '</td>';
					$parts[]  = '</tr>';
				}
				$parts[] = '</tbody>';
				$parts[] = '</table>';
				$parts[] = '</div>';
				$parts[] = '</details>';
				$parts[] = '</section>';
			}
			$html = implode( "\n", $parts );
		}

		wp_cache_set( $cache_key, $html, 'faz_cookie_policy', 5 * MINUTE_IN_SECONDS );
		self::$cookie_list_cache[ $cache_key ] = $html;
		return $html;
	}

	/**
	 * Decode an i18n JSON value (`{"en":"…","it":"…"}`) into the active
	 * language string. Plain strings pass through unchanged.
	 *
	 * Categories' `name`/`description` and cookies' `description`/`duration`
	 * are stored as JSON objects keyed by language code; mirror the decode
	 * logic of Cookie_Table_Shortcode::localize_category_name() so the
	 * generated policy doesn't leak raw JSON (wp.org topic
	 * "Performance Impact???", 1.16.0).
	 *
	 * Fallback chain: $lang → 'en' → first non-empty entry.
	 */
	private static function decode_i18n_text( $value, $lang ) {
		if ( ! is_string( $value ) || '' === $value ) {
			return '';
		}
		if ( '{' !== $value[0] ) {
			return $value;
		}
		$decoded = json_decode( $value, true );
		if ( ! is_array( $decoded ) ) {
			return $value;
		}
		if ( is_string( $lang ) && '' !== $lang && isset( $decoded[ $lang ] ) && is_string( $decoded[ $lang ] ) && '' !== $decoded[ $lang ] ) {
			return $decoded[ $lang ];
		}
		if ( isset( $decoded['en'] ) && is_string( $decoded['en'] ) && '' !== $decoded['en'] ) {
			return $decoded['en'];
		}
		foreach ( $decoded as $v ) {
			if ( is_string( $v ) && '' !== $v ) {
				return $v;
			}
		}
		return '';
	}

	/**
	 * Decode a cookie i18n value and consult the bundled field fallback before
	 * falling back to a different stored language.
	 *
	 * @param mixed  $value Cookie DB value.
	 * @param string $lang  Requested policy language.
	 * @param string $slug  Cookie name/slug.
	 * @param string $key   description|duration.
	 * @param string $domain Cookie domain used by domain-constrained catalogue entries.
	 * @return string
	 */
	private static function decode_cookie_i18n_text( $value, $lang, $slug, $key, $domain = '' ) {
		$decoded = array();
		if ( is_array( $value ) ) {
			$decoded = $value;
		} elseif ( is_string( $value ) && '' !== $value && '{' === $value[0] ) {
			$candidate = json_decode( $value, true );
			$decoded   = is_array( $candidate ) ? $candidate : array();
		}

		if ( isset( $decoded[ $lang ] ) && is_string( $decoded[ $lang ] ) && '' !== $decoded[ $lang ] ) {
			$translated = Cookie_Content_I18n::translate( $slug, $key, $decoded[ $lang ], $lang, $domain );
			return '' !== $translated ? $translated : $decoded[ $lang ];
		}

		$source  = '';
		$default = function_exists( 'faz_default_language' ) ? faz_default_language() : 'en';
		foreach ( array( $default, 'en' ) as $source_lang ) {
			if ( isset( $decoded[ $source_lang ] ) && is_string( $decoded[ $source_lang ] ) && '' !== $decoded[ $source_lang ] ) {
				$source = $decoded[ $source_lang ];
				break;
			}
		}
		if ( '' === $source ) {
			foreach ( $decoded as $entry ) {
				if ( is_string( $entry ) && '' !== $entry ) {
					$source = $entry;
					break;
				}
			}
		}
		if ( empty( $decoded ) && is_string( $value ) && ( '' === $value || '{' !== $value[0] ) ) {
			$source = $value;
		}

		// Plain legacy strings are values in the site's default language. Keep
		// custom administrator wording intact when rendering that language, and
		// consult the bundled catalogue only for a different missing language.
		$normalized_lang    = strtolower( str_replace( '_', '-', (string) $lang ) );
		$normalized_default = strtolower( str_replace( '_', '-', (string) $default ) );
		if ( empty( $decoded ) && '' !== $source && $normalized_lang === $normalized_default ) {
			return $source;
		}

		$translated = Cookie_Content_I18n::translate( $slug, $key, $source, $lang, $domain );
		return '' !== $translated ? $translated : self::decode_i18n_text( $value, $lang );
	}

	/**
	 * Resolve an already-decoded multilingual map ({ <lang> => string }) to the
	 * active language. Same fallback chain as the banner's
	 * Shortcodes::resolve_transfer_text() and the legacy table's
	 * Cookie_Table_Shortcode::localize() (active language →
	 * faz_default_language() → first non-empty entry) so the transfer
	 * country/safeguard text matches across the three declaration surfaces on
	 * sites whose default language isn't 'en'. Value is already a PHP array (the
	 * transfer countries/safeguard sub-objects arrive decoded from the cookie
	 * meta JSON, not as a raw JSON string).
	 *
	 * @param mixed  $map  Multilingual array, or a plain string.
	 * @param string $lang Preferred language code.
	 * @return string
	 */
	private static function resolve_i18n_array( $map, $lang ) {
		if ( is_string( $map ) ) {
			return $map;
		}
		if ( ! is_array( $map ) ) {
			return '';
		}
		if ( is_string( $lang ) && '' !== $lang && isset( $map[ $lang ] ) && is_string( $map[ $lang ] ) && '' !== $map[ $lang ] ) {
			return $map[ $lang ];
		}
		$default = function_exists( 'faz_default_language' ) ? faz_default_language() : 'en';
		if ( isset( $map[ $default ] ) && is_string( $map[ $default ] ) && '' !== $map[ $default ] ) {
			return $map[ $default ];
		}
		foreach ( $map as $v ) {
			if ( is_string( $v ) && '' !== $v ) {
				return $v;
			}
		}
		return '';
	}

	/**
	 * Decode a cookie's `meta` value and extract the normalised third-country
	 * transfer sub-object. Mirrors Cookie::get_transfer()'s disabled default so
	 * a legacy/absent/corrupt meta never fatals and never renders a disclosure.
	 *
	 * @param mixed $raw_meta The cookie's raw `meta` column (JSON string / array).
	 * @return array{enabled:bool,countries:array,safeguard:array}
	 */
	private static function decode_transfer_meta( $raw_meta ) {
		$default = array(
			'enabled'   => false,
			'countries' => array(),
			'safeguard' => array(),
		);
		if ( is_array( $raw_meta ) ) {
			$meta = $raw_meta;
		} elseif ( is_string( $raw_meta ) && '' !== $raw_meta ) {
			$meta = json_decode( $raw_meta, true );
		} else {
			$meta = null;
		}
		if ( ! is_array( $meta ) || ! isset( $meta['transfer'] ) || ! is_array( $meta['transfer'] ) ) {
			return $default;
		}
		$transfer = $meta['transfer'];
		return array(
			'enabled'   => ! empty( $transfer['enabled'] ),
			'countries' => ( isset( $transfer['countries'] ) && is_array( $transfer['countries'] ) ) ? $transfer['countries'] : array(),
			'safeguard' => ( isset( $transfer['safeguard'] ) && is_array( $transfer['safeguard'] ) ) ? $transfer['safeguard'] : array(),
		);
	}

	/**
	 * Storage kind of a cookie row from its raw `meta` column: 'local' or
	 * 'session' for a Web Storage key the scan found, 'cookie' otherwise.
	 *
	 * @param mixed $raw_meta The cookie's raw `meta` column (JSON string / array).
	 * @return string
	 */
	private static function decode_storage_meta( $raw_meta ) {
		if ( is_array( $raw_meta ) ) {
			$meta = $raw_meta;
		} elseif ( is_string( $raw_meta ) && '' !== $raw_meta ) {
			$meta = json_decode( $raw_meta, true );
		} else {
			$meta = null;
		}
		$kind = is_array( $meta ) && isset( $meta['storage'] ) && is_string( $meta['storage'] ) ? strtolower( trim( $meta['storage'] ) ) : '';
		return in_array( $kind, array( 'local', 'session' ), true ) ? $kind : 'cookie';
	}

	/**
	 * Decode a cookie's `meta` value and return its provider privacy-policy URL
	 * (#360), or '' when absent, malformed or not an absolute http(s) URL.
	 *
	 * Reads the raw column like decode_transfer_meta() because this renderer
	 * works on the shared inventory rows, not on Cookie objects; the scheme
	 * check mirrors Cookie::sanitize_policy_url_value() so a value written by
	 * an older sanitiser or a direct DB edit still cannot print a javascript:
	 * href.
	 *
	 * @param mixed $raw_meta The cookie's raw `meta` column (JSON string / array).
	 * @return string
	 */
	private static function decode_policy_url_meta( $raw_meta ) {
		if ( is_array( $raw_meta ) ) {
			$meta = $raw_meta;
		} elseif ( is_string( $raw_meta ) && '' !== $raw_meta ) {
			$meta = json_decode( $raw_meta, true );
		} else {
			$meta = null;
		}
		if ( ! is_array( $meta ) || empty( $meta['policy_url'] ) || ! is_string( $meta['policy_url'] ) ) {
			return '';
		}
		// The one URL contract every surface shares (#365 review): a looser
		// regex here rendered links the banner and the REST API treat as empty.
		// class_exists() lets the autoloader resolve it under WordPress; a
		// harness that loads this file alone, without the cookie model, gets
		// the model's own first-stage check rather than a fatal.
		if ( class_exists( '\\FazCookie\\Admin\\Modules\\Cookies\\Includes\\Cookie' ) ) {
			return \FazCookie\Admin\Modules\Cookies\Includes\Cookie::sanitize_policy_url_value( $meta['policy_url'] );
		}
		$url = trim( $meta['policy_url'] );
		return ( strlen( $url ) <= 2048 && preg_match( '#^https?://[^\x00-\x20\x7f]+$#i', $url ) ) ? $url : '';
	}

	/**
	 * Load the visitor-facing cookie inventory once for every policy surface.
	 *
	 * Both the table renderer and the international-transfer disclosure consume
	 * the same JOIN. Sharing the raw, filtered rows prevents a second query when
	 * both sections are rendered on a cache miss while preserving their existing
	 * language-specific output caches.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	private static function load_public_cookie_rows() {
		if ( null !== self::$public_cookie_rows_cache ) {
			return self::$public_cookie_rows_cache;
		}

		global $wpdb;
		$cookies_table    = $wpdb->prefix . 'faz_cookies';
		$categories_table = $wpdb->prefix . 'faz_cookie_categories';
		if ( ! self::table_exists( $cookies_table ) || ! self::table_exists( $categories_table ) ) {
			self::$public_cookie_rows_cache = array();
			return self::$public_cookie_rows_cache;
		}

		// Column aliases preserve the legacy renderer field names while reading
		// the current schema. Custom table names derive only from $wpdb->prefix.
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared,WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.DirectDatabaseQuery,WordPress.DB.DirectDatabaseQuery.NoCaching
		$rows = $wpdb->get_results(
			"SELECT c.cookie_id, c.name AS cookie_name, c.domain AS cookie_domain,
			        c.duration AS cookie_duration, c.description AS cookie_description,
			        c.meta AS cookie_meta, c.category AS category_id,
			        cat.name AS category_name, cat.description AS category_description,
			        cat.slug AS category_slug
			   FROM `{$cookies_table}` AS c
			   LEFT JOIN `{$categories_table}` AS cat ON c.category = cat.category_id
			   ORDER BY cat.priority ASC, c.name ASC",
			ARRAY_A
		);

		$rows = array_values( array_filter( (array) $rows, function ( $row ) {
			if ( 'wordpress-internal' === (string) ( $row['category_slug'] ?? '' ) ) {
				return false;
			}
			$name = (string) ( $row['cookie_name'] ?? '' );
			return ! class_exists( '\\FazCookie\\Frontend\\Frontend' )
				|| ! \FazCookie\Frontend\Frontend::is_declaration_suppressed( $name );
		} ) );

		self::$public_cookie_rows_cache = $rows;
		return self::$public_cookie_rows_cache;
	}

	/**
	 * Collect the flagged third-country transfer disclosures, resolved to $lang.
	 *
	 * Returns a list of [ name, country, safeguard ] for every cookie with
	 * transfer.enabled=true, EXCLUDING the wordpress-internal category and any
	 * WP-internal cookie (same guards as build_cookie_list_html) so an admin-only
	 * cookie can never surface. Cached 5 min in the faz_cookie_policy group,
	 * matching the cookie-list cache lifetime.
	 *
	 * @param string $lang Active policy language.
	 * @return array<int,array{name:string,country:string,safeguard:string}>
	 */
	private static function collect_transfer_disclosures( $lang ) {
		$cache_key = 'faz_cookie_policy_transfers_' . $lang;
		if ( isset( self::$transfer_cache[ $cache_key ] ) ) {
			return self::$transfer_cache[ $cache_key ];
		}
		$cached = wp_cache_get( $cache_key, 'faz_cookie_policy' );
		if ( false !== $cached && is_array( $cached ) ) {
			self::$transfer_cache[ $cache_key ] = $cached;
			return $cached;
		}

		$rows = self::load_public_cookie_rows();

		$out = array();
		foreach ( (array) $rows as $row ) {
			$name = (string) ( $row['cookie_name'] ?? '' );
			$transfer = self::decode_transfer_meta( $row['cookie_meta'] ?? '' );
			if ( empty( $transfer['enabled'] ) ) {
				continue;
			}
			$out[] = array(
				'name'      => $name,
				'country'   => self::resolve_i18n_array( $transfer['countries'], $lang ),
				'safeguard' => self::resolve_i18n_array( $transfer['safeguard'], $lang ),
			);
		}

		wp_cache_set( $cache_key, $out, 'faz_cookie_policy', 5 * MINUTE_IN_SECONDS );
		self::$transfer_cache[ $cache_key ] = $out;
		return $out;
	}

	/**
	 * Build the "International data transfers" policy section.
	 *
	 * Emits a neutral framing paragraph in the transfer regime of the document's
	 * jurisdiction, followed by a per-cookie list of recipient country +
	 * admin-described safeguard. It states the FACT that a transfer occurs and
	 * surfaces the safeguard — it NEVER asserts the transfer is legally valid
	 * (that is the site controller's responsibility). Returns '' when no cookie
	 * is flagged (empty-state), so the section and its accountability
	 * fingerprint are absent on a default-OFF install.
	 *
	 * Until 1.34.2 the paragraph was hard-wired to GDPR Art. 44-49 and "EU
	 * adequacy decision" for every jurisdiction, so an LGPD policy — whose own
	 * scaffold cites Art. 33-36 LGPD — or a POPIA policy (section 72) ended up
	 * citing two incompatible transfer regimes in one document, and a CCPA
	 * policy told Californian readers about a European framework with no
	 * bearing on them. The intro and the no-country row label now come from
	 * transfer_intro() / transfer_outside_label(), keyed on $jurisdiction; the
	 * GDPR text is unchanged.
	 *
	 * The fixed section labels are resolved in the policy language via the same
	 * switch_to_locale( faz_wp_locale( $lang ) ) mechanism the banner template
	 * generator (class-template::generate()) and the banner REST endpoint use,
	 * so they follow $lang like the per-cookie country/safeguard values do —
	 * instead of resolving against the ambient request locale (which differs
	 * from $lang when the policy is rendered via the [faz_cookie_policy_complete
	 * lang="…"] attribute or the preview REST endpoint).
	 *
	 * @param string $lang         Active policy language.
	 * @param string $jurisdiction Effective jurisdiction of the document; defaults
	 *                             to gdpr-strict, the historical behaviour.
	 * @return string HTML section, or '' when nothing is flagged.
	 */
	private static function international_transfers_section( $lang, $jurisdiction = 'gdpr-strict' ) {
		$rows = self::collect_transfer_disclosures( $lang );
		if ( empty( $rows ) ) {
			return '';
		}
		$jurisdiction = is_string( $jurisdiction ) && '' !== $jurisdiction ? $jurisdiction : 'gdpr-strict';

		// Resolve every fixed label in the policy language up front (see docblock),
		// then build the markup after restoring the locale.
		$switched         = self::switch_to_policy_locale( $lang );
		$heading          = esc_html__( 'International data transfers', 'faz-cookie-manager' );
		$intro            = self::transfer_intro( $jurisdiction );
		$recipient_label  = esc_html__( 'Recipient country:', 'faz-cookie-manager' );
		$outside_label    = self::transfer_outside_label( $jurisdiction, false );
		$safeguard_label  = esc_html__( 'Safeguard:', 'faz-cookie-manager' );
		self::restore_policy_locale( $switched );

		$parts   = array();
		$parts[] = '<section class="faz-cookie-policy-transfers">';
		$parts[] = '<h2 class="faz-cookie-policy-transfers-title">' . $heading . '</h2>';
		$parts[] = '<p>' . $intro . '</p>';
		$parts[] = '<ul class="faz-cookie-policy-transfers-list">';
		foreach ( $rows as $r ) {
			$line = '<code>' . esc_html( (string) $r['name'] ) . '</code>';
			if ( '' !== (string) $r['country'] ) {
				$line .= ' &mdash; ' . $recipient_label . ' ' . esc_html( (string) $r['country'] );
			} else {
				$line .= ' &mdash; ' . $outside_label;
			}
			if ( '' !== (string) $r['safeguard'] ) {
				$line .= '. ' . $safeguard_label . ' ' . wp_kses_post( (string) $r['safeguard'] );
			}
			$parts[] = '<li>' . $line . '</li>';
		}
		$parts[] = '</ul>';
		$parts[] = '</section>';
		return "\n" . implode( "\n", $parts );
	}

	/**
	 * Framing paragraph of the "International data transfers" section, in the
	 * transfer regime of the document's jurisdiction.
	 *
	 * Each text states the fact of a transfer and the mechanisms that regime
	 * recognises; none asserts that the operator's transfer is valid. The CCPA
	 * has no transfer-regime concept, so its document (and any jurisdiction not
	 * listed here — the safe default is to name NO regime rather than the wrong
	 * one) gets the neutral paragraph with no legal citation.
	 *
	 * Must be called inside switch_to_policy_locale()/restore_policy_locale()
	 * so the string resolves in the policy language.
	 *
	 * @param string $jurisdiction Effective jurisdiction.
	 * @return string Escaped paragraph text.
	 */
	private static function transfer_intro( $jurisdiction ) {
		switch ( $jurisdiction ) {
			case 'gdpr-strict':
				return esc_html__( 'Some cookies listed above may transfer your personal data to a country outside the EU/EEA that does not have an EU adequacy decision. Under Articles 44 to 49 of the GDPR, such transfers require a valid transfer mechanism (for example an adequacy decision, Standard Contractual Clauses, or your explicit and informed consent). The recipient country and the safeguard described by the operator of this site are listed below so that you can make an informed choice.', 'faz-cookie-manager' );
			case 'lgpd-brazil':
				return esc_html__( 'Some cookies listed above may transfer your personal data outside Brazil. Under Articles 33 to 36 of the LGPD, such transfers require a valid transfer mechanism (for example a destination country recognised by the ANPD as providing an adequate level of protection, standard contractual clauses approved by the ANPD, or your specific and highlighted consent). The recipient country and the safeguard described by the operator of this site are listed below so that you can make an informed choice.', 'faz-cookie-manager' );
			case 'popia-southafrica':
				return esc_html__( 'Some cookies listed above may transfer your personal information outside South Africa. Under section 72 of POPIA, such transfers require a valid ground (for example a recipient bound by a law, binding corporate rules or a binding agreement that provides a substantially similar level of protection, or your consent). The recipient country and the safeguard described by the operator of this site are listed below so that you can make an informed choice.', 'faz-cookie-manager' );
			case 'turkey-kvkk':
				return esc_html__( 'Some cookies listed above may transfer your personal data outside Türkiye. Under Article 9 of the KVKK (Law 6698, as amended in 2024), such transfers rest on an adequacy decision of the Board (Article 9(1)-(2)); on one of the appropriate safeguards in Article 9(4) — the Standard Contracts announced by the Board and notified within five business days (Article 9(4)(c) and 9(5)), binding corporate rules approved by the Board (Article 9(4)(b)), or a written undertaking authorised by the Board (Article 9(4)(ç)); or, only for occasional transfers and after you have been informed of the possible risks, on your explicit consent (Article 9(6)(a)). The recipient country and the safeguard described by the operator of this site are listed below so that you can make an informed choice.', 'faz-cookie-manager' );
			default:
				return esc_html__( 'Some cookies listed above may transfer your personal information to a country other than the one you are browsing from. The recipient country and the safeguard described by the operator of this site are listed below so that you can make an informed choice.', 'faz-cookie-manager' );
		}
	}

	/**
	 * Label for a flagged cookie whose recipient country the operator did not
	 * name: "outside <the territory this document's law covers>". Used in the
	 * per-row table indicator (sentence case) and in the section list after the
	 * dash (lower case). Jurisdictions without a transfer territory in this
	 * document (CCPA, or anything unknown) get the neutral "another country".
	 *
	 * Must be called inside switch_to_policy_locale()/restore_policy_locale().
	 *
	 * @param string $jurisdiction  Effective jurisdiction.
	 * @param bool   $sentence_case True for the table cell, false for the list item.
	 * @return string Escaped label.
	 */
	private static function transfer_outside_label( $jurisdiction, $sentence_case ) {
		switch ( $jurisdiction ) {
			case 'gdpr-strict':
				return $sentence_case
					? esc_html__( 'Transfers personal data outside the EU/EEA', 'faz-cookie-manager' )
					: esc_html__( 'transfers personal data outside the EU/EEA', 'faz-cookie-manager' );
			case 'lgpd-brazil':
				return $sentence_case
					? esc_html__( 'Transfers personal data outside Brazil', 'faz-cookie-manager' )
					: esc_html__( 'transfers personal data outside Brazil', 'faz-cookie-manager' );
			case 'popia-southafrica':
				return $sentence_case
					? esc_html__( 'Transfers personal information outside South Africa', 'faz-cookie-manager' )
					: esc_html__( 'transfers personal information outside South Africa', 'faz-cookie-manager' );
			case 'turkey-kvkk':
				return $sentence_case
					? esc_html__( 'Transfers personal data outside Türkiye', 'faz-cookie-manager' )
					: esc_html__( 'transfers personal data outside Türkiye', 'faz-cookie-manager' );
			default:
				return $sentence_case
					? esc_html__( 'Transfers personal data to another country', 'faz-cookie-manager' )
					: esc_html__( 'transfers personal data to another country', 'faz-cookie-manager' );
		}
	}

	/**
	 * Switch the WordPress locale to the policy language so fixed __()/esc_html__()
	 * labels resolve in that language, mirroring class-template::generate() and the
	 * banner REST endpoint (single source of truth: faz_wp_locale()). No-op when
	 * the helpers are unavailable or the target locale already matches the active
	 * one — so the common case (ambient locale already == $lang, e.g. WPML/Polylang
	 * per-page) stays a byte-identical no-op.
	 *
	 * @param string $lang Policy language code.
	 * @return bool Whether a switch happened; pass it to restore_policy_locale().
	 */
	private static function switch_to_policy_locale( $lang ) {
		if ( ! function_exists( 'faz_wp_locale' ) || ! function_exists( 'switch_to_locale' ) ) {
			return false;
		}
		$target = faz_wp_locale( (string) $lang );
		if ( '' === $target || ( function_exists( 'get_locale' ) && $target === get_locale() ) ) {
			return false;
		}
		return (bool) switch_to_locale( $target );
	}

	/**
	 * Pair switch_to_policy_locale(): restore the previous locale when a switch
	 * actually happened.
	 *
	 * @param bool $switched Return value of switch_to_policy_locale().
	 * @return void
	 */
	private static function restore_policy_locale( $switched ) {
		if ( $switched && function_exists( 'restore_previous_locale' ) ) {
			restore_previous_locale();
		}
	}

	/**
	 * Drop list-item lines whose only content is a bold label and an
	 * empty/whitespace tail. Applies after placeholder substitution so a
	 * blank admin field doesn't leave behind "**Label:** — " in the
	 * rendered policy.
	 *
	 * Matched shapes (case-insensitive, multiline):
	 *   `- **Anything:**`            → drop
	 *   `- **Anything:**  `          → drop
	 *   `- **Anything:** —  `        → drop
	 *   `- **Anything:**  —  `       → drop
	 *   `- **Anything:**  -  `       → drop (ASCII dash variants)
	 *   `* **Anything:** , ,`        → drop (also stray separators)
	 *
	 * NOT matched (kept):
	 *   `- **Address:** Via Roma 10`        → real content present
	 *   `- **Phone:** +39 02 1234`          → digits/text present
	 *   `- **Title** (without colon)`       → not the "label: value" shape
	 *
	 * @param string $markdown
	 * @return string
	 */
	/**
	 * Whether the shortcode asked to keep the scaffold's leading H1 title.
	 *
	 * Default is false (the title is dropped). Accepts the usual truthy strings
	 * so `show_title="true"`, `="1"`, `="yes"`, `="on"` all enable it.
	 *
	 * @param array $atts Shortcode attributes.
	 * @return bool
	 */
	private static function should_show_title( $atts ) {
		if ( ! is_array( $atts ) || ! isset( $atts['show_title'] ) ) {
			return false;
		}
		$val = strtolower( trim( (string) $atts['show_title'] ) );
		return in_array( $val, array( '1', 'true', 'yes', 'on' ), true );
	}

	/**
	 * Remove the scaffold's leading level-1 ATX heading ("# Cookie Policy").
	 *
	 * Only the FIRST line is touched, and only when it is a single-`#` heading;
	 * deeper headings (`## …`) are body structure and are preserved. A scaffold
	 * without a leading H1 is returned unchanged.
	 *
	 * @param string $markdown
	 * @return string
	 */
	private static function strip_leading_h1( $markdown ) {
		if ( ! is_string( $markdown ) || '' === $markdown ) {
			return (string) $markdown;
		}
		// \A + optional leading blank lines, then a single `#` followed by at
		// least one space/tab (so `## …` H2 does NOT match) and the heading text,
		// then the line break(s). Replaced once.
		return (string) preg_replace( '/\A\s*#[ \t]+\S[^\n]*\R+/u', '', $markdown, 1 );
	}

	/**
	 * Resolve the separate privacy-notice URL for the policy body.
	 *
	 * Prefers the generator's own field; falls back to the WordPress core
	 * privacy-policy page (Settings → Privacy) so a site that already declared
	 * one there does not have to retype it. Returns '' when neither is set —
	 * strip_empty_markdown_links() then degrades the link to plain text.
	 *
	 * @param array $settings Cookie Policy settings.
	 * @return string
	 */
	private static function privacy_policy_url( array $settings ) {
		$configured = trim( self::scalar_string( $settings['privacy_policy_url'] ?? '' ) );
		if ( '' !== $configured ) {
			return $configured;
		}
		return function_exists( 'get_privacy_policy_url' ) ? (string) get_privacy_policy_url() : '';
	}

	/**
	 * Degrade markdown links whose URL placeholder resolved to nothing.
	 *
	 * `Generator::substitute()` blanks unknown/empty tokens, so a template
	 * line like `[Privacy Policy]({{PRIVACY_POLICY_URL}})` becomes
	 * `[Privacy Policy]()` — which markdown_to_html() will NOT turn into an
	 * anchor (the URL is empty), leaving raw markdown syntax visible in a
	 * published legal document. Rewrite those to their plain label so the
	 * sentence still reads correctly. Falls back to the original markdown on
	 * PCRE error, like the sibling strip helpers.
	 *
	 * @param string $markdown Policy markdown, post-substitution.
	 * @return string
	 */
	private static function strip_empty_markdown_links( $markdown ) {
		if ( ! is_string( $markdown ) || '' === $markdown ) {
			return (string) $markdown;
		}
		// `[label]()` and `[label](   )` → `label`. The label class excludes
		// brackets so nested/malformed pairs are left untouched.
		$cleaned = preg_replace( '/\[([^\]\[\n]*)\]\([ \t]*\)/', '$1', $markdown );
		return null === $cleaned ? $markdown : $cleaned;
	}

	/**
	 * Name the controller in the scaffold when no name is saved.
	 *
	 * Replaces the bold `**{{COMPANY_NAME}}**` of running prose — in the
	 * shipped scaffolds, the subject of the opening sentence — with the
	 * neutral formula of the template language, taking with it a lead word
	 * that only fits a company name (UNNAMED_CONTROLLER_LEAD_WORDS). The
	 * formula is plain text: bold marked the saved name, not the sentence.
	 *
	 * Label rows (`- **Data controller:** {{COMPANY_NAME}}`) are not bold
	 * around the placeholder and are left alone: a row whose only content is
	 * the missing name is dropped by strip_empty_label_lines(), as before.
	 *
	 * @param string $scaffold     Scaffold markdown, before substitution.
	 * @param string $lang         Template language.
	 * @param string $company_name Escaped controller name from build_data().
	 * @return string
	 */
	private static function name_unnamed_controller( $scaffold, $lang, $company_name ) {
		if ( '' !== trim( (string) $company_name ) || false === strpos( $scaffold, '**{{COMPANY_NAME}}**' ) ) {
			return $scaffold;
		}
		$formula = isset( self::UNNAMED_CONTROLLER_LABELS[ $lang ] ) ? self::UNNAMED_CONTROLLER_LABELS[ $lang ] : self::UNNAMED_CONTROLLER_LABELS['en'];
		$lead    = '';
		if ( isset( self::UNNAMED_CONTROLLER_LEAD_WORDS[ $lang ] ) ) {
			$words = array_map(
				function ( $word ) {
					return preg_quote( $word, '/' );
				},
				self::UNNAMED_CONTROLLER_LEAD_WORDS[ $lang ]
			);
			// A whole word, preceded by whitespace: never the tail of another.
			$lead = '(?:(?<=\s)(?:' . implode( '|', $words ) . ')[ \t]+)?';
		}
		$named = preg_replace( '/' . $lead . '\*\*\{\{COMPANY_NAME\}\}\*\*/u', $formula, $scaffold );
		return null === $named ? $scaffold : $named;
	}

	/**
	 * Remove the sentences that carry an empty bold value (`****`).
	 *
	 * A scaffold sentence such as `contact us at **{{COMPANY_EMAIL}}**.` reads
	 * `contact us at ****.` when the field is empty. Only the sentence holding
	 * the empty value goes; the rest of the paragraph stays byte for byte. A
	 * line that is nothing but the emptied value (`**{{COMPANY_EMAIL}}**`
	 * alone under a contact heading) goes too: markdown_to_html() has no
	 * horizontal-rule syntax, so such a line is never a rule, and keeping it
	 * printed a literal `****` to visitors.
	 *
	 * @param string $markdown Substituted policy markdown.
	 * @return string Cleaned markdown.
	 */
	private static function strip_empty_value_sentences( $markdown ) {
		if ( false === strpos( $markdown, '****' ) ) {
			return $markdown;
		}
		$lines = preg_split( '/(\r\n|\n)/', $markdown, -1, PREG_SPLIT_DELIM_CAPTURE );
		if ( false === $lines ) {
			return $markdown;
		}
		$out = '';
		foreach ( $lines as $i => $line ) {
			// Even offsets are lines, odd ones the newline that followed them.
			if ( 1 === $i % 2 || false === strpos( $line, '****' ) ) {
				$out .= $line;
				continue;
			}
			// Split after sentence-ending punctuation followed by a capital,
			// keeping the whitespace so the surviving sentences are rejoined byte
			// for byte. The capital keeps `Art. 12(3)` inside its sentence.
			$parts = preg_split( '/(?<=[.!?])(\s+)(?=\p{Lu})/u', $line, -1, PREG_SPLIT_DELIM_CAPTURE );
			if ( false === $parts ) {
				$out .= $line;
				continue;
			}
			// A capital after a dot is not enough: the legal citations carry
			// abbreviations followed by one (`Cal. Civ. Code`, `Reg. UE
			// 2016/679`). Split there, the sentence holding the empty value
			// lost only its head and the policy opened on `Civ. Code §§ …)` or
			// `UE 2016/679) …`. A part that ends in a short abbreviation — one
			// letter, or a capital and up to two lower-case letters (`Cal.`,
			// `Civ.`, `Reg.`, `Art.`, `Nr.`, `Inc.`, `z.`), or the French
			// `Règl.` — is joined to the next. Joining two real sentences only
			// removes more when one of them holds the empty value, which is the
			// safe direction.
			$sentences = array();
			for ( $j = 0, $n = count( $parts ); $j < $n; $j += 2 ) {
				$gap  = isset( $parts[ $j + 1 ] ) ? $parts[ $j + 1 ] : '';
				$last = count( $sentences ) - 1;
				if ( $last >= 0 && preg_match( '/(?:^|[^\p{L}])(?:\p{L}|\p{Lu}\p{Ll}{1,2}|Règl)\.$/u', $sentences[ $last ][0] ) ) {
					$sentences[ $last ][0] .= $sentences[ $last ][1] . $parts[ $j ];
					$sentences[ $last ][1]  = $gap;
					continue;
				}
				$sentences[] = array( $parts[ $j ], $gap );
			}
			$kept = '';
			foreach ( $sentences as $sentence ) {
				if ( false !== strpos( $sentence[0], '****' ) ) {
					continue;
				}
				$kept .= $sentence[0] . $sentence[1];
			}
			// A list marker or heading prefix left alone carries nothing.
			$out .= preg_match( '/^\s*(?:[-*+]|\d+\.|#{1,6})?\s*$/', $kept ) ? '' : rtrim( $kept );
		}
		// A heading whose only sentence went (the scaffold's closing
		// "Contact" section) would stand over nothing: drop it too.
		return self::strip_headings_over_nothing( $out );
	}

	/**
	 * Drop a heading left standing over nothing by the strip helpers.
	 *
	 * Only when what follows is the end or a heading of the same or a higher
	 * level, so a heading directly followed by its own subsections stays.
	 *
	 * @param string $markdown Policy markdown.
	 * @return string
	 */
	private static function strip_headings_over_nothing( $markdown ) {
		$cleaned = preg_replace( '/^(#{1,6})[ \t][^\n]*\n(?:[ \t]*\n)*(?=\z|(?!\1#)#+[ \t])/m', '', $markdown );
		return null === $cleaned ? $markdown : $cleaned;
	}

	/**
	 * Remove bullet lines whose only content is an empty "**Label:**" run.
	 *
	 * Strips list items that render as a bold label with no value (plus any
	 * trailing dashes/dots/commas), then collapses the blank lines the
	 * deletion leaves behind. Falls back to the original markdown on PCRE error.
	 *
	 * When every item of a list goes, the sentence that introduced it goes
	 * too, and so does a heading left over nothing: with no controller saved
	 * the GDPR and POPIA scaffolds otherwise told visitors "The data
	 * controller … is:" and stopped there. A list that keeps one item keeps
	 * its introduction.
	 *
	 * @param string $markdown Raw policy markdown.
	 * @return string Cleaned markdown.
	 */
	private static function strip_empty_label_lines( $markdown ) {
		if ( ! is_string( $markdown ) || '' === $markdown ) {
			return (string) $markdown;
		}
		// `[\s\-—–·,]*` allows a mixture of whitespace, ASCII hyphen,
		// en-dash, em-dash, middle dot and comma in the trailing run.
		// `m` flag = ^/$ match per line. Each removed item is first marked
		// with a byte no scaffold carries, so the lists it emptied can be
		// found; the mark is then removed exactly where the item was.
		$mark    = "\x1A";
		$pattern = '/^[ \t]*[-*][ \t]+\*\*[^*\n]+:\*\*[\s\-—–·,]*\r?$/mu';
		$marked  = false === strpos( $markdown, $mark ) ? preg_replace( $pattern, $mark, $markdown ) : null;
		if ( null === $marked ) {
			$marked = preg_replace( $pattern, '', $markdown );
			if ( null === $marked ) {
				// Regex error (e.g. PCRE compile fail under exotic PHP build).
				// Fall back to the un-cleaned source rather than nuking the policy.
				return $markdown;
			}
		}
		$cleaned = $marked;
		if ( false !== strpos( $marked, $mark ) ) {
			$lines   = explode( "\n", $marked );
			$dropped = false;
			$count   = count( $lines );
			for ( $i = 0; $i < $count; $i++ ) {
				if ( $mark !== rtrim( $lines[ $i ], "\r" ) ) {
					continue;
				}
				// The list around this item: contiguous item lines, removed or not.
				$first = $i;
				while ( $first > 0 && self::is_list_line( $lines[ $first - 1 ], $mark ) ) {
					--$first;
				}
				$last = $i;
				while ( $last + 1 < $count && self::is_list_line( $lines[ $last + 1 ], $mark ) ) {
					++$last;
				}
				$i     = $last;
				$whole = true;
				for ( $k = $first; $k <= $last; $k++ ) {
					if ( $mark !== rtrim( $lines[ $k ], "\r" ) ) {
						$whole = false;
						break;
					}
				}
				if ( ! $whole ) {
					continue;
				}
				$intro = $first - 1;
				while ( $intro >= 0 && '' === trim( $lines[ $intro ] ) ) {
					--$intro;
				}
				if ( $intro >= 0 && ':' === substr( rtrim( $lines[ $intro ] ), -1 ) && 1 !== preg_match( '/^[ \t]*(?:#|[-*+][ \t]|\d+\.[ \t])/', $lines[ $intro ] ) ) {
					$lines[ $intro ] = $mark;
					$dropped         = true;
				}
			}
			$cleaned = str_replace( $mark, '', implode( "\n", $lines ) );
			if ( $dropped ) {
				$cleaned = self::strip_headings_over_nothing( $cleaned );
			}
		}
		// Collapse the 2+ blank lines the deletion may have left behind so
		// the markdown parser doesn't render extra paragraph spacing.
		$cleaned = (string) preg_replace( "/(\r?\n){3,}/", "\n\n", $cleaned );
		return $cleaned;
	}

	/**
	 * Whether a markdown line is a list item, or one strip_empty_label_lines()
	 * marked as removed.
	 *
	 * @param string $line Line, without its newline.
	 * @param string $mark The removal mark.
	 * @return bool
	 */
	private static function is_list_line( $line, $mark ) {
		return $mark === rtrim( $line, "\r" ) || 1 === preg_match( '/^[ \t]*[-*+][ \t]/', $line );
	}

	/**
	 * Build a comma-separated services list from settings.
	 *
	 * The "None declared." fallback is the one fixed label on this path and is
	 * resolved in the policy language (none_declared_label()), like every
	 * other fixed label of the document — not in the ambient request locale.
	 *
	 * @param array  $settings
	 * @param string $lang Policy language; decides the locale of the fallback.
	 * @return string
	 */
	private static function build_services_list( array $settings, $lang = 'en' ) {
		$services = (array) ( $settings['third_party_services'] ?? array() );
		if ( empty( $services ) ) {
			return self::none_declared_label( $lang );
		}
		// Display-name map. Brand names are verbatim (registered marks).
		// Grouped here in the same category buckets used by the admin form
		// and the API allowlist — single source of truth for service IDs.
		$names = array(
			// Analytics
			'ga4'           => 'Google Analytics 4',
			'gtm'           => 'Google Tag Manager',
			'matomo'        => 'Matomo Analytics',
			'plausible'     => 'Plausible Analytics',
			'mixpanel'      => 'Mixpanel',
			'amplitude'     => 'Amplitude',
			'heap'          => 'Heap',
			'fathom'        => 'Fathom Analytics',
			'statcounter'   => 'Statcounter',
			// Heatmaps / session recording
			'hotjar'        => 'Hotjar',
			'clarity'       => 'Microsoft Clarity',
			'mouseflow'     => 'Mouseflow',
			'smartlook'     => 'Smartlook',
			'luckyorange'   => 'Lucky Orange',
			'fullstory'     => 'FullStory',
			'logrocket'     => 'LogRocket',
			'crazyegg'      => 'Crazy Egg',
			// Advertising pixels
			'gads'          => 'Google Ads',
			'meta'          => 'Meta (Facebook) Pixel',
			'tiktok'        => 'TikTok Pixel',
			'linkedin'      => 'LinkedIn Insight Tag',
			'msuet'         => 'Microsoft UET',
			'twitter'       => 'Twitter (X) Pixel',
			'pinterest'     => 'Pinterest Tag',
			'reddit'        => 'Reddit Pixel',
			'snap'          => 'Snapchat Pixel',
			'quora'         => 'Quora Pixel',
			'outbrain'      => 'Outbrain',
			'taboola'       => 'Taboola',
			'criteo'        => 'Criteo',
			// CDN / edge / performance
			'cf'            => 'Cloudflare',
			'fastly'        => 'Fastly',
			'akamai'        => 'Akamai',
			'cloudfront'    => 'Amazon CloudFront',
			'bunnycdn'      => 'BunnyCDN',
			'jsdelivr'      => 'jsDelivr',
			// Anti-bot / forms
			'recaptcha'     => 'Google reCAPTCHA',
			'hcaptcha'      => 'hCaptcha',
			'turnstile'     => 'Cloudflare Turnstile',
			'akismet'       => 'Akismet',
			// Maps / embeds / media
			'gmaps'         => 'Google Maps',
			'mapbox'        => 'Mapbox',
			'osm'           => 'OpenStreetMap',
			'youtube'       => 'YouTube (embed)',
			'vimeo'         => 'Vimeo (embed)',
			'twitterembed'  => 'Twitter / X (embed)',
			'instagram'     => 'Instagram (embed)',
			'spotify'       => 'Spotify (embed)',
			'soundcloud'    => 'SoundCloud (embed)',
			'wistia'        => 'Wistia',
			'brightcove'    => 'Brightcove',
			'jwplayer'      => 'JW Player',
			// Chat / support
			'intercom'      => 'Intercom',
			'zendesk'       => 'Zendesk Chat',
			'crisp'         => 'Crisp',
			'livechat'      => 'LiveChat',
			'tawk'          => 'Tawk.to',
			'drift'         => 'Drift',
			'hubspotchat'   => 'HubSpot Chat',
			'tidio'         => 'Tidio',
			// Email / marketing automation
			'mailchimp'        => 'Mailchimp',
			'activecampaign'   => 'ActiveCampaign',
			'convertkit'       => 'ConvertKit / Kit',
			'hubspot'          => 'HubSpot',
			'brevo'            => 'Brevo (formerly Sendinblue)',
			'klaviyo'          => 'Klaviyo',
			'pardot'           => 'Salesforce Pardot',
			'marketo'          => 'Adobe Marketo Engage',
			'adobe'            => 'Adobe Analytics',
			// Payments / commerce
			'stripe'        => 'Stripe',
			'paypal'        => 'PayPal',
			'square'        => 'Square',
			'shopify'       => 'Shopify',
			// Social sign-in / auth
			'google_signin'   => 'Sign in with Google',
			'apple_signin'    => 'Sign in with Apple',
			'facebook_signin' => 'Sign in with Facebook',
			'auth0'           => 'Auth0',
			'okta'            => 'Okta',
			// Error / RUM monitoring
			'sentry'        => 'Sentry',
			'newrelic'      => 'New Relic',
			'datadog'       => 'Datadog',
			'bugsnag'       => 'Bugsnag',
			'raygun'        => 'Raygun',
			// Personalisation / A-B testing
			'optimizely'    => 'Optimizely',
			'vwo'           => 'VWO',
			'convert'       => 'Convert.com',
			'abtasty'       => 'AB Tasty',
			// Push notifications
			'onesignal'     => 'OneSignal',
			'pushwoosh'     => 'Pushwoosh',
			'fcm'           => 'Firebase Cloud Messaging',
		);
		$display = array();
		foreach ( $services as $svc ) {
			if ( is_string( $svc ) && isset( $names[ $svc ] ) ) {
				$display[] = $names[ $svc ];
			}
		}
		return $display ? implode( ', ', array_map( 'esc_html', $display ) ) : self::none_declared_label( $lang );
	}

	/**
	 * "None declared." resolved in the policy language.
	 *
	 * @param string $lang Policy language.
	 * @return string Escaped label.
	 */
	private static function none_declared_label( $lang ) {
		$switched   = self::switch_to_policy_locale( $lang );
		$active     = self::policy_locale_active( $lang );
		$translated = __( 'None declared.', 'faz-cookie-manager' );
		self::restore_policy_locale( $switched );
		return esc_html( self::policy_label( $lang, 'None declared.', $translated, $active, self::NONE_DECLARED_LABELS ) );
	}

	/**
	 * "No cookies declared." resolved in the policy language: what the
	 * "Cookies used" section says when the inventory is empty.
	 *
	 * @param string $lang Policy language.
	 * @return string Escaped sentence.
	 */
	private static function no_cookies_declared_label( $lang ) {
		$switched   = self::switch_to_policy_locale( $lang );
		$active     = self::policy_locale_active( $lang );
		$translated = __( 'No cookies declared.', 'faz-cookie-manager' );
		self::restore_policy_locale( $switched );
		return esc_html( self::policy_label( $lang, 'No cookies declared.', $translated, $active, self::NO_COOKIES_DECLARED_LABELS ) );
	}

	/**
	 * Pick a fixed label of the document in the policy language.
	 *
	 * gettext answers only for the locale WordPress is actually in. A policy
	 * language with no installed locale (pt-BR, es and bg ship no catalogue,
	 * and switch_to_locale() refuses a locale the site has not installed)
	 * got the English msgid, or, when the switch failed under another ambient
	 * locale, that locale's translation: an Italian label inside a Brazilian
	 * policy. So a translation is used only when the policy locale is the
	 * active one and it says something other than the msgid; otherwise the
	 * label shipped for the template language, as the date and the
	 * disclaimer are; otherwise the msgid.
	 *
	 * @param string $lang       Policy language.
	 * @param string $msgid      English source string.
	 * @param string $translated __() of $msgid under the policy locale.
	 * @param bool   $active     Whether the policy locale was the active one.
	 * @param array  $bundled    Template language => label.
	 * @return string Unescaped label.
	 */
	private static function policy_label( $lang, $msgid, $translated, $active, array $bundled ) {
		if ( $active && is_string( $translated ) && '' !== $translated && $msgid !== $translated ) {
			return $translated;
		}
		return isset( $bundled[ $lang ] ) ? $bundled[ $lang ] : $msgid;
	}

	/**
	 * Whether the WordPress locale in force is the one of the policy language.
	 *
	 * @param string $lang Policy language.
	 * @return bool
	 */
	private static function policy_locale_active( $lang ) {
		if ( ! function_exists( 'faz_wp_locale' ) || ! function_exists( 'get_locale' ) ) {
			return false;
		}
		$target = faz_wp_locale( (string) $lang );
		return '' !== $target && $target === get_locale();
	}

	/** Page the plugin's name links to in the standard disclaimer. */
	const PLUGIN_HOMEPAGE_URL = 'https://fabiodalez.it/progetti/faz-cookie-manager/';

	/**
	 * Disclaimer block. Admin-configurable since 1.16.2:
	 *   - `disclaimer.show` (bool, default true): hide the block entirely.
	 *   - `disclaimer.text` (string, default ''): when non-empty, replaces
	 *     the standard FAZ disclaimer with custom markup (filtered via
	 *     wp_kses_post). When empty, the standard localised text is used.
	 *
	 * Wrapper changed from <footer> to <div class="faz-cookie-policy-disclaimer">
	 * in 1.16.2 so the element does not introduce a landmark inside an <article>
	 * (Gooloo feedback: <footer> is an HTML5 landmark and visually disrupts
	 * themes that style page <footer> globally).
	 *
	 * @param string $jurisdiction
	 * @param string $lang
	 * @param array  $data     Includes OFFICIAL_RESOURCES_URL.
	 * @param array  $settings Full settings array (reads `disclaimer.*`).
	 * @return string HTML <div> block, or empty string when hidden.
	 */
	private static function disclaimer( $jurisdiction, $lang, array $data, array $settings = array() ) {
		$disc = is_array( $settings['disclaimer'] ?? null ) ? $settings['disclaimer'] : array();
		$show = array_key_exists( 'show', $disc ) ? (bool) $disc['show'] : true;
		if ( ! $show ) {
			return '';
		}
		$custom = isset( $disc['text'] ) && is_string( $disc['text'] ) ? trim( $disc['text'] ) : '';
		if ( '' !== $custom ) {
			// Admin-provided text. Allow inline HTML (links, em, strong) but
			// run through wp_kses_post for safety since the outer render()
			// pass skips kses for $html_value tokens here.
			$body = wp_kses_post( $custom );
		} else {
			$texts = array(
				'en'    => 'This cookie policy was generated by FAZ Cookie Manager using a template scaffold for the %s jurisdiction. Templates do not constitute legal advice. The administrator of this site remains the data controller under applicable law and is responsible for the accuracy and adequacy of the published content. For jurisdiction-specific guidance, consult: %s.',
				'it'    => 'Questa cookie policy è stata generata da FAZ Cookie Manager usando uno scaffold modello per la giurisdizione %s. I modelli non costituiscono consulenza legale. L\'amministratore di questo sito resta il titolare del trattamento dei dati ai sensi della legge applicabile ed è responsabile dell\'accuratezza e adeguatezza dei contenuti pubblicati. Per indicazioni specifiche per la giurisdizione, consultare: %s.',
				'fr'    => 'Cette politique de cookies a été générée par FAZ Cookie Manager à partir d\'un modèle pour la juridiction %s. Les modèles ne constituent pas un conseil juridique. L\'administrateur de ce site reste le responsable du traitement au sens de la loi applicable et est responsable de l\'exactitude et de l\'adéquation du contenu publié. Pour des conseils spécifiques à la juridiction, consultez : %s.',
				'de'    => 'Diese Cookie-Richtlinie wurde von FAZ Cookie Manager aus einer Vorlage für die Rechtsordnung %s generiert. Vorlagen stellen keine Rechtsberatung dar. Der Administrator dieser Website bleibt für die Datenverarbeitung verantwortlich und für die Richtigkeit und Angemessenheit der veröffentlichten Inhalte verantwortlich. Für rechtsraumspezifische Hinweise siehe: %s.',
				'es'    => 'Esta política de cookies fue generada por FAZ Cookie Manager a partir de una plantilla para la jurisdicción %s. Las plantillas no constituyen asesoramiento legal. El administrador de este sitio sigue siendo el responsable del tratamiento de datos según la ley aplicable y es responsable de la exactitud y adecuación del contenido publicado. Para orientación específica de la jurisdicción, consulte: %s.',
				'pt-BR' => 'Esta política de cookies foi gerada pelo FAZ Cookie Manager a partir de um modelo para a jurisdição %s. Os modelos não constituem aconselhamento jurídico. O administrador deste site permanece como controlador dos dados conforme a lei aplicável e é responsável pela exatidão e adequação do conteúdo publicado. Para orientação específica da jurisdição, consulte: %s.',
				'bg'    => 'Тази политика за бисквитки е генерирана от FAZ Cookie Manager въз основа на образец за юрисдикция %s. Образците не представляват правен съвет. Администраторът на този сайт остава администратор на лични данни съгласно приложимото право и носи отговорност за точността и адекватността на публикуваното съдържание. За насоки, специфични за юрисдикцията, направете справка с: %s.',
				'cs'    => 'Tyto zásady používání cookies byly vygenerovány pluginem FAZ Cookie Manager na základě šablony pro jurisdikci %s. Šablony nepředstavují právní poradenství. Provozovatel tohoto webu zůstává správcem osobních údajů ve smyslu platných právních předpisů a odpovídá za správnost a přiměřenost zveřejněného obsahu. Pro informace specifické pro danou jurisdikci se obraťte na: %s.',
				'nl'    => 'Dit cookiebeleid is gegenereerd door FAZ Cookie Manager op basis van een sjabloon voor het rechtsgebied %s. Sjablonen vormen geen juridisch advies. De beheerder van deze website blijft de verwerkingsverantwoordelijke in de zin van het toepasselijke recht en is verantwoordelijk voor de juistheid en toereikendheid van de gepubliceerde inhoud. Raadpleeg voor richtsnoeren die specifiek zijn voor het rechtsgebied: %s.',
				'hr'    => 'Ova pravila o kolačićima generirao je FAZ Cookie Manager na temelju predloška za jurisdikciju %s. Predlošci ne predstavljaju pravni savjet. Administrator ove web stranice ostaje voditelj obrade osobnih podataka u skladu s mjerodavnim pravom i odgovoran je za točnost i primjerenost objavljenog sadržaja. Za smjernice specifične za jurisdikciju pogledajte: %s.',
				'tr'    => 'Bu çerez politikası, FAZ Cookie Manager tarafından %s yetki alanı için bir şablon iskelet kullanılarak oluşturulmuştur. Şablonlar hukuki tavsiye niteliği taşımaz. Bu sitenin yöneticisi, geçerli yasa kapsamında veri sorumlusu olarak kalır ve yayımlanan içeriğin doğruluğundan ve yeterliliğinden sorumludur. Yetki alanına özgü rehberlik için başvurun: %s.',
			);
			$tpl = $texts[ $lang ] ?? $texts['en'];
			// The plugin's name links to its page, in every language: the name
			// is the same literal in all of them. Done on the template, before
			// sprintf(), so only this occurrence is linked and never a
			// jurisdiction label; the markup carries no "%" for sprintf to read.
			$tpl = str_replace(
				'FAZ Cookie Manager',
				'<a href="' . esc_url( self::PLUGIN_HOMEPAGE_URL ) . '" rel="noopener" target="_blank">FAZ Cookie Manager</a>',
				$tpl
			);
			$jurisdiction_label = self::jurisdiction_display_name( $jurisdiction, $lang );
			$url = (string) ( $data['OFFICIAL_RESOURCES_URL'] ?? '' );
			$url_html = $url ? '<a href="' . esc_url( $url ) . '" rel="noopener" target="_blank">' . esc_html( $url ) . '</a>' : '—';
			$body = sprintf( $tpl, '<strong>' . esc_html( $jurisdiction_label ) . '</strong>', $url_html );
		}
		return "\n" . '<div class="faz-cookie-policy-disclaimer">' . $body . '</div>';
	}

	/**
	 * NFR-03 graceful no-op: when no template is found AND no settings.
	 *
	 * @param string $jurisdiction
	 * @param string $lang
	 * @return string Admin-only HTML notice, public output empty.
	 */
	private static function no_template_notice( $jurisdiction, $lang ) {
		if ( current_user_can( 'manage_options' ) ) {
			return '<div class="faz-cookie-policy-empty notice notice-warning"><p>' .
				sprintf(
					/* translators: 1: jurisdiction, 2: lang */
					esc_html__( 'FAZ Cookie Policy: no template scaffold found for jurisdiction "%1$s" and language "%2$s". Configure the generator under FAZ Cookie Manager → Cookie Policy.', 'faz-cookie-manager' ),
					esc_html( $jurisdiction ),
					esc_html( $lang )
				) .
				'</p></div>';
		}
		return ''; // anonymous visitors see nothing
	}

	/**
	 * Admin-only notice used instead of publishing a policy whose mandatory
	 * jurisdiction-specific identity/contact declarations are empty.
	 *
	 * @param bool $rendered True when the policy is rendered anyway (every
	 *                       regime but POPIA), false when the notice replaces it.
	 * @return string
	 */
	private static function incomplete_configuration_notice( $rendered = false ) {
		if ( ! current_user_can( 'manage_options' ) ) {
			return '';
		}
		// A policy that still renders is already in front of visitors, so
		// "before publishing" was wrong for it (#342): say what they see now.
		$message = $rendered
			? __( 'FAZ Cookie Policy: visitors see this policy, but the company name or contact email it requires is missing. Fill them in in the Cookie Policy settings.', 'faz-cookie-manager' )
			: __( 'FAZ Cookie Policy: complete the fields required for the selected jurisdiction before publishing this policy.', 'faz-cookie-manager' );
		return '<div class="faz-cookie-policy-empty notice notice-warning"><p>' . esc_html( $message ) . '</p></div>';
	}

	/**
	 * FR-07 compute the policy version hash. The hash is exposed in two ways:
	 *
	 *  1. As a <meta name="faz-policy-version"> in <head>, when wp_head has
	 *     not yet fired. Useful for AJAX / fragment renders.
	 *  2. As a data-faz-policy-version="..." attribute on the <article>
	 *     wrapper itself — always present, survives the the_content/wp_head
	 *     ordering issue (shortcodes run AFTER wp_head, so a late
	 *     add_action('wp_head', ...) would be a no-op).
	 *
	 * The <meta> tag was previously placed inline inside <article> as well,
	 * but HTML5 disallows <meta> inside <body> without itemprop attributes,
	 * so browsers and Playwright's DOM dropped it. The data-attribute is a
	 * standards-clean alternative.
	 *
	 * @param string $template_path      Bundled template path.
	 * @param array  $data               Effective substitution data.
	 * @param string $effective_scaffold Bundled/gettext-composed Markdown.
	 * @return string Policy version hash (also used as data-attribute value).
	 */
	private static function register_version_meta( $template_path, array $data, $effective_scaffold = '' ) {
		static $registered = false;
		static $static_hash = '';
		$hash = Generator::policy_version_hash( $template_path, $data, $effective_scaffold );
		// Multiple shortcodes on the same page must not register multiple
		// add_action callbacks (would emit duplicate <meta> tags). Guard
		// with a static flag; the first call stashes its hash, the closure
		// reads the closed-over value at fire time.
		if ( ! $registered && did_action( 'wp_head' ) === 0 ) {
			$static_hash  = $hash;
			$registered_ref = &$static_hash; // closure captures by reference so the
			                                  // hash can still update if later renders
			                                  // happen before wp_head fires.
			add_action( 'wp_head', function () use ( &$registered_ref ) {
				echo '<meta name="faz-policy-version" content="' . esc_attr( $registered_ref ) . '">' . "\n";
			}, 99 );
			$registered = true;
		} elseif ( $registered ) {
			// Subsequent shortcode renders on the same page update the stash
			// to whatever the last render produced. The closure echoes the
			// final value when wp_head fires (which is BEFORE the_content
			// runs in canonical rendering, but for shortcodes called via
			// AJAX / REST `template_redirect` will have fired before render).
			$static_hash = $hash;
		}
		return $hash;
	}

	// ---------- Lang helpers ----------

	/**
	 * Whether the given language can identify an administrator-authored policy.
	 *
	 * @param string $lang Language code (normalised before comparison).
	 * @return bool
	 */
	private static function is_supported_lang( $lang ) {
		return Generator::is_valid_policy_language( $lang );
	}

	/**
	 * Canonicalise a language code: underscores → hyphens, lowercase the
	 * language part and uppercase the region part (e.g. pt_br → pt-BR).
	 *
	 * @param string $lang Raw language code.
	 * @return string Normalised language code.
	 */
	private static function normalize_lang( $lang ) {
		return Generator::normalize_language_code( $lang );
	}

	/**
	 * Map a WordPress locale to a policy template language code.
	 *
	 * Reduces a full locale to the template's language key (it_IT → it,
	 * en_US → en), preserving pt-BR as the only region-qualified template.
	 *
	 * @param string $wp_locale WordPress locale (e.g. from get_locale()).
	 * @return string Template language code; 'en' when empty.
	 */
	private static function wp_locale_to_template_lang( $wp_locale ) {
		// it_IT → it, en_US → en, pt_BR → pt-BR.
		if ( '' === $wp_locale ) {
			return 'en';
		}
		$wp_locale = str_replace( '-', '_', $wp_locale );
		if ( 'pt_BR' === $wp_locale ) {
			return 'pt-BR';
		}
		$base = strtolower( strtok( $wp_locale, '_' ) );
		return $base;
	}

	// ---------- Misc helpers ----------

	/**
	 * Prefix of the options recording since when each policy variant has
	 * served its current text.
	 *
	 * One option per variant (document, jurisdiction, language), shape
	 * array( 'key' => '<content key>', 'since' => 'Y-m-d H:i:s' site-local ).
	 * One row each rather than one shared array: the first renders of two
	 * languages right after a scan run at the same moment, and a shared
	 * read-modify-write would let one of them drop the other's date. The rows
	 * are bounded by the variants a site serves, so nothing ever has to be
	 * evicted, and the faz_% sweep in uninstall.php removes them.
	 */
	const CONTENT_DATE_PREFIX = 'faz_policy_date_';

	private const POLICY_DATE_PLACEHOLDER = 'FAZPOLICYAUTODATE87C0';
	private const POLICY_URL_PLACEHOLDER  = 'https://faz-policy.invalid/request-path-87c0';

	/**
	 * Whether a render may record a new date. Off while the admin previews
	 * unsaved settings: a draft is not a text visitors were ever served.
	 *
	 * @var bool
	 */
	private static $record_content_dates = true;

	/**
	 * Render for the admin preview: same output, but a text seen only in the
	 * preview never gets a date, so saving it days later dates it on the day
	 * visitors actually start reading it.
	 *
	 * @param array<string,string> $atts Shortcode attributes.
	 * @return string HTML.
	 */
	public static function render_preview( $atts = array() ) {
		$previous                   = self::$record_content_dates;
		self::$record_content_dates = false;
		try {
			return self::render( $atts );
		} finally {
			self::$record_content_dates = $previous;
		}
	}

	/**
	 * Since when the policy variant a visitor is about to read has served
	 * this exact text.
	 *
	 * "Last updated" used to print the day of the request, so the date moved
	 * every day while the declaration stayed the same — the opposite of what
	 * the line tells a visitor. It now prints the day the variant's text last
	 * changed, so it moves only when the text does. A text changed and then
	 * changed back is a change too, and moves the date.
	 *
	 * The key hashes the sanitized policy HTML with placeholders for the
	 * automatic date and the request URL. It includes the rendered disclaimer
	 * and ignores settings that have no effect on this variant.
	 *
	 * @param string $variant Document option, jurisdiction, language and title mode.
	 * @param string $key     Hash of the sanitized body.
	 * @return string Site-local 'Y-m-d H:i:s'.
	 */
	private static function content_changed_at( $variant, $key ) {
		$now = function_exists( 'current_time' ) ? current_time( 'mysql' ) : gmdate( 'Y-m-d H:i:s' );
		if ( ! function_exists( 'get_option' ) || ! function_exists( 'update_option' ) || ! function_exists( 'add_option' ) ) {
			return $now;
		}
		$name = self::CONTENT_DATE_PREFIX . md5( (string) $variant );

		$row   = get_option( $name, null );
		$valid = is_array( $row )
			&& isset( $row['key'], $row['since'] )
			&& is_string( $row['key'] )
			&& is_string( $row['since'] )
			&& false !== strtotime( $row['since'] );
		if ( $valid && $row['key'] === $key ) {
			return $row['since'];
		}
		if ( ! self::$record_content_dates ) {
			return $now;
		}

		$value = array(
			'key'   => $key,
			'since' => $now,
		);
		if ( null === $row ) {
			add_option( $name, $value, '', 'no' );
		} else {
			update_option( $name, $value, false );
		}
		return $now;
	}

	/**
	 * Format a date in the policy template's language.
	 *
	 * Localises the month name to the template language (not the site locale)
	 * and assembles day/month/year in that language's conventional order.
	 *
	 * @param string      $lang Template language code.
	 * @param string|null $when Site-local 'Y-m-d H:i:s'; null for today.
	 * @return string Human-readable localised date.
	 */
	private static function format_date( $lang, $when = null ) {
		$ts = is_string( $when ) && '' !== $when
			? $when
			: ( function_exists( 'current_time' ) ? current_time( 'mysql' ) : gmdate( 'Y-m-d H:i:s' ) );
		$ts_unix = strtotime( $ts );
		// date_i18n() localises month names to the SITE locale, not the policy
		// template's language, so an it/fr/bg policy on an English site still
		// printed an English month name ("3 June 2026" instead of "3 giugno
		// 2026"). Localise the month explicitly per template language and
		// assemble the date in that language's usual order.
		$day        = (int) gmdate( 'j', $ts_unix );
		$month      = (int) gmdate( 'n', $ts_unix );
		$year       = gmdate( 'Y', $ts_unix );
		$months     = self::month_names( $lang );
		$month_name = $months[ $month - 1 ] ?? gmdate( 'F', $ts_unix );
		switch ( $lang ) {
			case 'en':
				return sprintf( '%s %d, %s', $month_name, $day, $year );       // June 3, 2026
			case 'de':
				return sprintf( '%d. %s %s', $day, $month_name, $year );       // 3. Juni 2026
			case 'es':
			case 'pt-BR':
				return sprintf( '%d de %s de %s', $day, $month_name, $year );  // 3 de junho de 2026
			case 'bg':
				return sprintf( '%d %s %s г.', $day, $month_name, $year );     // 3 юни 2026 г.
			case 'cs':
				// Czech dates take an ordinal day (trailing dot) and decline the
				// month into the genitive — month_names() returns those forms.
				return sprintf( '%d. %s %s', $day, $month_name, $year );       // 3. června 2026
			case 'hr':
				// Croatian, like Czech, uses an ordinal day and the genitive
				// month, and also closes the ordinal year with a dot.
				return sprintf( '%d. %s %s.', $day, $month_name, $year );      // 3. lipnja 2026.
			default:
				return sprintf( '%d %s %s', $day, $month_name, $year );        // it / fr / nl: 3 giugno 2026
		}
	}

	/**
	 * Localised month names for a template language.
	 *
	 * @param string $lang Template language code.
	 * @return string[] Zero-indexed list of 12 month names; English fallback.
	 */
	private static function month_names( $lang ) {
		$names = array(
			'en'    => array( 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December' ),
			'it'    => array( 'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre' ),
			'fr'    => array( 'janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre' ),
			'de'    => array( 'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember' ),
			'es'    => array( 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre' ),
			'pt-BR' => array( 'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro' ),
			'bg'    => array( 'януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември' ),
			// Genitive forms: Czech declines the month when written in a date
			// ("3. června 2026"), and month_names() is only ever consumed by
			// format_date(), so storing the genitive here keeps the date correct.
			'cs'    => array( 'ledna', 'února', 'března', 'dubna', 'května', 'června', 'července', 'srpna', 'září', 'října', 'listopadu', 'prosince' ),
			'nl'    => array( 'januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december' ),
			// Genitive forms, for the same reason as Czech ("3. lipnja 2026.").
			'hr'    => array( 'siječnja', 'veljače', 'ožujka', 'travnja', 'svibnja', 'lipnja', 'srpnja', 'kolovoza', 'rujna', 'listopada', 'studenoga', 'prosinca' ),
			'tr'    => array( 'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık' ),
		);
		return $names[ $lang ] ?? $names['en'];
	}

	/**
	 * Format the data-retention period as a localised "%d months" string.
	 *
	 * @param array  $settings Settings array (reads `retention_months`).
	 * @param string $lang     Template language code.
	 * @return string Localised retention label; defaults to 12 months.
	 */
	private static function format_retention( array $settings, $lang ) {
		$value  = $settings['retention_months'] ?? 12;
		$months = is_scalar( $value ) ? (int) $value : 12;
		if ( $months <= 0 ) { $months = 12; }
		return self::format_months( $months, $lang );
	}

	/**
	 * Months the consent log is kept before the daily purge deletes it.
	 *
	 * Mirrors Activator::run_retention_cleanup(), which reads the same option
	 * key with the same default; Settings::sanitize_option() clamps the stored
	 * value to 1-120, and a hand-written non-positive value falls back to the
	 * default here rather than publishing "0 months".
	 *
	 * @return int
	 */
	private static function consent_log_retention_months() {
		$settings = get_option( 'faz_settings' );
		$value    = is_array( $settings ) && isset( $settings['consent_logs'] ) && is_array( $settings['consent_logs'] )
			? ( $settings['consent_logs']['retention'] ?? 12 )
			: 12;
		$months   = is_scalar( $value ) ? (int) $value : 12;
		return $months > 0 ? $months : 12;
	}

	/**
	 * Format a month count as a localised "%d months" string.
	 *
	 * Each language takes its own count form, by the CLDR plural rule of that
	 * language: until 1.34.2 only Dutch and Croatian did, so a site keeping
	 * records for one month published "1 months", "1 mesi", "1 Monate", and a
	 * Czech policy said "2 měsíců" where Czech says "2 měsíce".
	 *
	 * Deliberately not _n(). The policy is rendered in the TEMPLATE language,
	 * which is chosen per policy and is often not the site's WordPress locale,
	 * and _n() answers in the locale: an Italian policy on an English site
	 * would get the English plural. The words live with the rest of the
	 * template text, keyed by template language, as the month names do.
	 *
	 * @param int    $months Positive month count.
	 * @param string $lang   Template language code.
	 * @return string
	 */
	private static function format_months( $months, $lang ) {
		$months = (int) $months;
		$one    = 1 === $months;
		$labels = array(
			'en'    => $one ? '%d month' : '%d months',
			'it'    => $one ? '%d mese' : '%d mesi',
			// French counts 0 and 1 as singular; "mois" is invariable anyway.
			'fr'    => '%d mois',
			'de'    => $one ? '%d Monat' : '%d Monate',
			'es'    => $one ? '%d mes' : '%d meses',
			'pt-BR' => $one ? '%d mês' : '%d meses',
			'bg'    => $one ? '%d месец' : '%d месеца',
			'cs'    => self::czech_month_label( $months ),
			'nl'    => $one ? '%d maand' : '%d maanden',
			'hr'    => self::croatian_month_label( $months ),
			'tr'    => '%d ay', // Ay adları sayıyla değişmez.
		);
		return sprintf( $labels[ $lang ] ?? $labels['en'], $months );
	}

	/**
	 * Czech count form for "month": 1 takes the singular ("měsíc"), exactly
	 * 2-4 the few form ("měsíce"), everything else — 0, 5 and up, and 22, 23,
	 * 24, which Czech does not treat like 2-4 — the genitive plural
	 * ("měsíců"). CLDR: one = 1; few = 2..4; other.
	 *
	 * @param int $months Month count (positive).
	 * @return string sprintf() pattern with one %d.
	 */
	private static function czech_month_label( $months ) {
		if ( 1 === $months ) {
			return '%d měsíc';
		}
		if ( $months >= 2 && $months <= 4 ) {
			return '%d měsíce';
		}
		return '%d měsíců';
	}

	/**
	 * Croatian count form for "month": 1, 21, 31… take the singular
	 * ("mjesec"), 2-4, 22-24… the paucal ("mjeseca"), everything else —
	 * including 11-14 — the genitive plural ("mjeseci").
	 *
	 * @param int $months Month count (positive).
	 * @return string sprintf() pattern with one %d.
	 */
	private static function croatian_month_label( $months ) {
		$mod10  = $months % 10;
		$mod100 = $months % 100;
		if ( 1 === $mod10 && 11 !== $mod100 ) {
			return '%d mjesec';
		}
		if ( $mod10 >= 2 && $mod10 <= 4 && ( $mod100 < 12 || $mod100 > 14 ) ) {
			return '%d mjeseca';
		}
		return '%d mjeseci';
	}

	/**
	 * Human-readable, localised display name for a jurisdiction.
	 *
	 * @param string $jurisdiction Jurisdiction key (e.g. 'gdpr-strict').
	 * @param string $lang         Template language code.
	 * @return string Localised label; English or raw key as fallback.
	 */
	private static function jurisdiction_display_name( $jurisdiction, $lang ) {
		$names = array(
			'gdpr-strict'       => array( 'en' => 'GDPR (EU/EEA/UK)', 'it' => 'GDPR (UE/SEE/UK)', 'fr' => 'RGPD (UE/EEE/UK)', 'de' => 'DSGVO (EU/EWR/UK)', 'es' => 'RGPD (UE/EEE/UK)', 'pt-BR' => 'GDPR (UE/EEE/UK)', 'bg' => 'GDPR (ЕС/ЕИП/Обединеното кралство)', 'cs' => 'GDPR (EU/EHP/UK)', 'nl' => 'AVG (EU/EER/VK)', 'hr' => 'GDPR (EU/EGP/UK)', 'tr' => 'GDPR (AB/AEA/BK)' ),
			'ccpa-california'   => array( 'en' => 'CCPA/CPRA (California)', 'it' => 'CCPA/CPRA (California)', 'fr' => 'CCPA/CPRA (Californie)', 'de' => 'CCPA/CPRA (Kalifornien)', 'es' => 'CCPA/CPRA (California)', 'pt-BR' => 'CCPA/CPRA (Califórnia)', 'bg' => 'CCPA/CPRA (Калифорния)', 'cs' => 'CCPA/CPRA (Kalifornie)', 'nl' => 'CCPA/CPRA (Californië)', 'hr' => 'CCPA/CPRA (Kalifornija)', 'tr' => 'CCPA/CPRA (Kaliforniya)' ),
			'lgpd-brazil'       => array( 'en' => 'LGPD (Brazil)', 'it' => 'LGPD (Brasile)', 'fr' => 'LGPD (Brésil)', 'de' => 'LGPD (Brasilien)', 'es' => 'LGPD (Brasil)', 'pt-BR' => 'LGPD (Brasil)', 'bg' => 'LGPD (Бразилия)', 'cs' => 'LGPD (Brazílie)', 'nl' => 'LGPD (Brazilië)', 'hr' => 'LGPD (Brazil)', 'tr' => 'LGPD (Brezilya)' ),
			'popia-southafrica' => array( 'en' => 'POPIA (South Africa)', 'it' => 'POPIA (Sudafrica)', 'fr' => 'POPIA (Afrique du Sud)', 'de' => 'POPIA (Südafrika)', 'es' => 'POPIA (Sudáfrica)', 'pt-BR' => 'POPIA (África do Sul)', 'bg' => 'POPIA (Южна Африка)', 'cs' => 'POPIA (Jihoafrická republika)', 'nl' => 'POPIA (Zuid-Afrika)', 'hr' => 'POPIA (Južna Afrika)', 'tr' => 'POPIA (Güney Afrika)' ),
			'turkey-kvkk'       => array( 'en' => 'KVKK (Türkiye)', 'it' => 'KVKK (Turchia)', 'fr' => 'KVKK (Turquie)', 'de' => 'KVKK (Türkei)', 'es' => 'KVKK (Turquía)', 'pt-BR' => 'KVKK (Turquia)', 'bg' => 'KVKK (Турция)', 'cs' => 'KVKK (Turecko)', 'nl' => 'KVKK (Turkije)', 'hr' => 'KVKK (Turska)', 'tr' => 'KVKK (Türkiye)' ),
		);
		return $names[ $jurisdiction ][ $lang ] ?? $names[ $jurisdiction ]['en'] ?? $jurisdiction;
	}

	/**
	 * Endonym (native display name) for a template language.
	 *
	 * @param string $lang    Language code to name.
	 * @param string $in_lang Language to express the name in (currently unused;
	 *                        names are returned as endonyms).
	 * @return string Native language name; raw code as fallback.
	 */
	private static function language_display_name( $lang, $in_lang ) {
		$names = array(
			'en'    => 'English',
			'it'    => 'Italiano',
			'fr'    => 'Français',
			'de'    => 'Deutsch',
			'es'    => 'Español',
			'pt-BR' => 'Português (Brasil)',
			'bg'    => 'Български',
			'cs'    => 'Čeština',
			'nl'    => 'Nederlands',
			'hr'    => 'Hrvatski',
			'tr'    => 'Türkçe',
		);
		return $names[ $lang ] ?? $lang;
	}

	/**
	 * Official data-protection authority URL for a jurisdiction.
	 *
	 * @param string $jurisdiction Jurisdiction key.
	 * @return string Authority URL, or empty string when unknown.
	 */
	private static function official_resources_url( $jurisdiction ) {
		$urls = array(
			'gdpr-strict'       => 'https://edpb.europa.eu/',
			'ccpa-california'   => 'https://cppa.ca.gov/',
			'lgpd-brazil'       => 'https://www.gov.br/anpd/pt-br',
			'popia-southafrica' => 'https://inforegulator.org.za/',
			'turkey-kvkk'       => 'https://www.kvkk.gov.tr/',
		);
		return $urls[ $jurisdiction ] ?? '';
	}

	/**
	 * Build the canonical URL of the current page for {{COOKIE_POLICY_URL}}.
	 *
	 * Derives the host from home_url() (admin-controlled) rather than the
	 * attacker-controlled Host header, and uses only the sanitised request
	 * path — query string and fragment are stripped so preview nonces never
	 * leak into the published policy text.
	 *
	 * @return string Canonical path-only home URL for the current request.
	 */
	private static function current_url() {
		// SECURITY: do NOT trust $_SERVER['HTTP_HOST'] for the host
		// component. The Host header is attacker-controlled (think Host
		// header injection); building the canonical URL of a published
		// Cookie Policy from it would let an attacker forge the
		// {{COOKIE_POLICY_URL}} placeholder to point at evil.com even
		// after esc_url() (which only validates the SHAPE of a URL,
		// not the hostname). We pull the host from home_url() — that
		// reads `siteurl` from wp_options, which is admin-controlled
		// and not derived from the request — and combine it with the
		// sanitised REQUEST_URI path. We also STRIP the query string
		// and fragment: rendering the policy from inside the WP
		// preview flow (?preview_id=…&preview_nonce=…) would otherwise
		// leak the preview nonce into the public policy text, as
		// reported by Gooloo. The canonical policy URL is its path
		// only — neither query state nor anchor belong in the
		// {{COOKIE_POLICY_URL}} placeholder.
		if ( ! isset( $_SERVER['REQUEST_URI'] ) ) {
			return home_url( '/' );
		}
		// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.MissingUnslash,WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
		$request_uri = wp_unslash( (string) $_SERVER['REQUEST_URI'] );
		// Normalise leading slash and drop any control chars / CR-LF
		// the request might have smuggled.
		$request_uri = preg_replace( '/[\x00-\x1F\x7F]/', '', (string) $request_uri );
		// Strip query string and fragment — keep only the path.
		$path = wp_parse_url( $request_uri, PHP_URL_PATH );
		if ( ! is_string( $path ) || '' === $path ) {
			return home_url( '/' );
		}
		$path = '/' . ltrim( $path, '/' );
		// REQUEST_URI is the full path from the web root, and home_url( $path )
		// appends to the home path: on a subdirectory install
		// (https://example.com/blog) that gave /blog/blog/cookie-policy/. Only
		// the origin comes from home_url(); the path is the request's own.
		$home = wp_parse_url( home_url( '/' ) );
		if ( ! is_array( $home ) || empty( $home['scheme'] ) || empty( $home['host'] ) ) {
			return home_url( $path );
		}
		return $home['scheme'] . '://' . $home['host']
			. ( empty( $home['port'] ) ? '' : ':' . (int) $home['port'] )
			. $path;
	}

	/**
	 * Whether a database table exists (exact name match).
	 *
	 * @param string $table Fully-qualified table name.
	 * @return bool True when the table is present.
	 */
	private static function table_exists( $table ) {
		global $wpdb;
		// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared,WordPress.DB.DirectDatabaseQuery,WordPress.DB.DirectDatabaseQuery.NoCaching
		return (string) $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $table ) ) === $table;
	}
}
