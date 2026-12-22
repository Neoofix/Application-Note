//! Dictée vocale avec la reconnaissance vocale de Windows (WinRT, `SpeechRecognizer`).
//!
//! **Vie privée** : pour la dictée, Windows envoie la voix aux serveurs de Microsoft
//! (« reconnaissance vocale en ligne »). L'interface (`dictee.js`) le dit et demande l'accord
//! avant la première écoute ; rien n'est écouté sans un clic ou un raccourci.
//!
//! Une seule écoute à la fois, dans son propre fil : `start` le lance, `stop` lui envoie un
//! message. L'interface choisit un numéro de séance et reçoit l'évènement `dictation`
//! (`{ session, kind, … }`) : `listening`, `hypothesis` (texte provisoire), `result` (texte
//! définitif), `quality` (bruit…), puis toujours un seul `stopped` ou `error`.
//!
//! Hors de Windows, `info().supported` est faux : l'interface explique la dictée du système.

use serde::Serialize;

/// Arrêt tout seul après ce temps de silence.
#[cfg(windows)]
const SILENCE_SECS: i64 = 60;

/// Une langue que Windows sait écouter.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Lang {
    pub tag: String,
    pub name: String,
}

#[derive(Debug, Default, Serialize)]
pub struct Info {
    /// "windows", "macos" ou "linux".
    pub platform: &'static str,
    pub supported: bool,
    pub languages: Vec<Lang>,
    /// Pourquoi les langues n'ont pas pu être lues (Windows N…).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<Problem>,
}

/// Problème expliqué à l'utilisateur, avec la page des Paramètres de Windows qui le règle.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Problem {
    pub code: &'static str,
    pub message: String,
    /// "microphone", "speech" ou "language" (`settings_uri`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page: Option<&'static str>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum Event {
    Listening { lang: String },
    Hypothesis { text: String },
    Result { text: String },
    Quality { message: &'static str },
    /// "user" (arrêt demandé), "silence" ou "ended" (Windows a arrêté l'écoute).
    Stopped { reason: &'static str },
    Error(Problem),
}

#[derive(Clone, Serialize)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Payload {
    session: u64,
    #[serde(flatten)]
    event: Event,
}

/// Adresses `ms-settings:` que Notes accepte d'ouvrir (aucune autre).
pub fn settings_uri(page: &str) -> Option<&'static str> {
    Some(match page {
        "microphone" => "ms-settings:privacy-microphone",
        "speech" => "ms-settings:privacy-speech",
        "language" => "ms-settings:regionlanguage",
        _ => return None,
    })
}

/// Langue installée à utiliser : celle demandée (français par défaut), sinon la même langue
/// d'un autre pays (fr-CA pour fr-FR). Jamais une autre langue sans le dire.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn pick_language(wanted: Option<&str>, available: &[Lang]) -> Option<String> {
    let wanted = wanted.map(str::trim).filter(|w| !w.is_empty()).unwrap_or("fr-FR");
    let main = |t: &str| t.split('-').next().unwrap_or("").to_ascii_lowercase();
    available
        .iter()
        .find(|l| l.tag.eq_ignore_ascii_case(wanted))
        .or_else(|| available.iter().find(|l| main(&l.tag) == main(wanted)))
        .map(|l| l.tag.clone())
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Problem {
    fn new(code: &'static str, message: &str, page: Option<&'static str>) -> Problem {
        Problem { code, message: message.into(), page }
    }

    pub fn language() -> Problem {
        Problem::new(
            "language",
            "Windows n'a pas la reconnaissance vocale de cette langue. Ajoute la langue (avec « Reconnaissance vocale ») dans les Paramètres de Windows, ou choisis-en une autre dans Paramètres › Général › Dictée vocale.",
            Some("language"),
        )
    }
    fn microphone() -> Problem {
        Problem::new(
            "mic-denied",
            "Windows ne laisse pas Notes utiliser le micro. Active « Accès au microphone » et « Autoriser les applications de bureau à accéder à votre microphone ».",
            Some("microphone"),
        )
    }
    fn no_microphone() -> Problem {
        Problem::new("no-mic", "Aucun micro trouvé. Branche un micro (ou un casque) et recommence.", None)
    }
    fn network() -> Problem {
        Problem::new("network", "La dictée de Windows a besoin d'Internet, et la connexion ne répond pas.", None)
    }

    /// Erreur d'une fonction de Windows (HRESULT) ; `detail` : texte donné par Windows.
    pub fn from_hresult(code: i32, detail: &str) -> Problem {
        match code as u32 {
            // SPERR_SPEECH_PRIVACY_POLICY_NOT_ACCEPTED
            0x8004_5509 => Problem::new(
                "speech-off",
                "La reconnaissance vocale en ligne est désactivée dans Windows. La dictée en a besoin : active-la dans Confidentialité › Voix, puis recommence.",
                Some("speech"),
            ),
            // E_ACCESSDENIED
            0x8007_0005 => Problem::microphone(),
            // MF_E_NO_CAPTURE_DEVICES_AVAILABLE, ERROR_NOT_FOUND (aucune entrée audio)
            0xC00D_ABE0 | 0x8007_0490 => Problem::no_microphone(),
            // SPERR_NOT_FOUND : pas de moteur pour cette langue
            0x8004_503A => Problem::language(),
            // REGDB_E_CLASSNOTREG : Windows N sans le pack multimédia
            0x8004_0154 => Problem::new(
                "missing",
                "Ce Windows n'a pas la reconnaissance vocale (éditions « N » : installe le « Media Feature Pack » dans les fonctionnalités facultatives).",
                None,
            ),
            // erreurs WinINet et délai dépassé
            0x8007_2EE2..=0x8007_2F9A => Problem::network(),
            0x8007_05B4 => Problem::new("timeout", "La reconnaissance vocale de Windows ne répond pas. Réessaie dans un instant.", None),
            c => {
                let detail = detail.trim().trim_end_matches('.');
                let what = if detail.is_empty() { String::new() } else { format!(" : {detail}") };
                Problem { code: "other", message: format!("La dictée de Windows s'est arrêtée{what} (code 0x{c:08X})."), page: None }
            }
        }
    }

    /// `SpeechRecognitionResultStatus` d'une écoute finie : Ok(raison d'arrêt) ou problème.
    pub fn from_status(status: i32) -> Result<&'static str, Problem> {
        match status {
            0 | 5 => Ok("ended"),    // Success, UserCanceled (une autre appli a pris le micro)
            7 | 8 => Ok("silence"),  // TimeoutExceeded, PauseLimitExceeded
            1 => Err(Problem::language()),
            4 => Err(Problem::new("audio", "Le son du micro est trop mauvais pour la dictée : rapproche-toi du micro ou réduis le bruit.", None)),
            9 => Err(Problem::network()),
            10 => Err(Problem { code: "mic-lost", message: "Le micro n'est pas disponible : débranché, refusé ou pris par une autre application.".into(), page: Some("microphone") }),
            s => Err(Problem { code: "other", message: format!("La dictée de Windows s'est arrêtée (état {s})."), page: None }),
        }
    }
}

/// `SpeechRecognitionAudioProblem` -> conseil affiché pendant l'écoute.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn quality_text(problem: i32) -> Option<&'static str> {
    Some(match problem {
        1 => "Il y a trop de bruit autour de toi.",
        2 => "Je n'entends rien : vérifie que le micro n'est pas coupé.",
        3 => "C'est trop fort : éloigne-toi un peu du micro.",
        4 => "Je t'entends mal : parle un peu plus fort.",
        5 => "Parle un peu moins vite.",
        6 => "Parle un peu plus vite.",
        _ => return None,
    })
}

const PLATFORM: &str = if cfg!(windows) {
    "windows"
} else if cfg!(target_os = "macos") {
    "macos"
} else {
    "linux"
};

/// Garde COM prêt en mode « multithread » (MTA) pour toute la durée de Notes : les fils qui
/// n'ont rien demandé à COM (ceux d'ici et de `ocr.rs`) y sont alors d'office, et les objets que
/// la bibliothèque `windows` garde en cache restent valables d'une écoute à l'autre.
#[cfg(windows)]
pub fn keep_mta() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        // SAFETY : aucun paramètre ; le jeton renvoyé n'est jamais rendu, exprès
        let _ = unsafe { ::windows::Win32::System::Com::CoIncrementMTAUsage() };
    });
}

/// Attend la fin d'une opération WinRT (`IAsyncOperation` ou `IAsyncAction`), `$secs` secondes
/// au plus ; ensuite elle est annulée et l'erreur ERROR_TIMEOUT est renvoyée.
/// À n'utiliser que dans un fil à part (MTA), jamais dans celui de la fenêtre.
#[cfg(windows)]
macro_rules! wait_winrt {
    ($op:expr, $secs:expr) => {{
        let op = $op;
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        op.when(move |_| {
            let _ = tx.send(());
        })?;
        if rx.recv_timeout(std::time::Duration::from_secs($secs)).is_ok() {
            // terminée : renvoie tout de suite le résultat (ou l'erreur)
            op.join()
        } else {
            let _ = op.Cancel();
            Err(::windows::core::Error::from_hresult(::windows::core::HRESULT(0x8007_05B4_u32 as i32)))
        }
    }};
}
#[cfg(windows)]
pub(crate) use wait_winrt;

#[cfg(windows)]
mod imp {
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::sync::Mutex;
    use std::time::Duration;

    use ::windows::core::HSTRING;
    use ::windows::Foundation::{TimeSpan, TypedEventHandler};
    use ::windows::Globalization::Language;
    use ::windows::Media::SpeechRecognition::{
        SpeechContinuousRecognitionCompletedEventArgs, SpeechContinuousRecognitionResultGeneratedEventArgs, SpeechContinuousRecognitionSession,
        SpeechRecognitionConfidence, SpeechRecognitionHypothesisGeneratedEventArgs, SpeechRecognitionQualityDegradingEventArgs, SpeechRecognitionResultStatus,
        SpeechRecognitionScenario, SpeechRecognitionTopicConstraint, SpeechRecognizer,
    };
    use tauri::{AppHandle, Emitter};

    use super::{pick_language, quality_text, Event, Info, Lang, Payload, Problem, PLATFORM, SILENCE_SECS};

    enum Msg {
        /// Arrêter en gardant la phrase en cours.
        Stop,
        /// Arrêter tout de suite.
        Cancel,
        /// Windows a fini l'écoute (`SpeechRecognitionResultStatus`).
        Ended(i32),
    }

    /// Écoute en cours (la dernière lancée).
    static CURRENT: Mutex<Option<Sender<Msg>>> = Mutex::new(None);
    /// Tenu pendant toute une écoute : la suivante attend que le micro soit rendu.
    static MIC: Mutex<()> = Mutex::new(());

    impl From<::windows::core::Error> for Problem {
        fn from(e: ::windows::core::Error) -> Problem {
            Problem::from_hresult(e.code().0, &e.message())
        }
    }

    fn languages() -> ::windows::core::Result<Vec<Lang>> {
        let list = SpeechRecognizer::SupportedTopicLanguages()?;
        let mut out = Vec::new();
        for i in 0..list.Size()? {
            let l = list.GetAt(i)?;
            out.push(Lang { tag: l.LanguageTag()?.to_string(), name: l.DisplayName()?.to_string() });
        }
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(out)
    }

    pub fn info() -> Info {
        // fil neuf : ceux de Tauri peuvent être réservés à l'interface (STA)
        let langs = std::thread::spawn(|| {
            super::keep_mta();
            languages()
        })
        .join();
        let (languages, problem) = match langs {
            Ok(Ok(l)) => (l, None),
            Ok(Err(e)) => (Vec::new(), Some(e.into())),
            Err(_) => (Vec::new(), Some(Problem::from_hresult(0x8000_FFFF_u32 as i32, ""))),
        };
        Info { platform: PLATFORM, supported: true, languages, problem }
    }

    pub fn start(app: AppHandle, session: u64, lang: Option<String>) -> Result<(), String> {
        let (tx, rx) = channel();
        let old = CURRENT.lock().unwrap_or_else(|e| e.into_inner()).replace(tx.clone());
        if let Some(old) = old {
            let _ = old.send(Msg::Cancel);
        }
        let run = move || {
            super::keep_mta();
            let _mic = MIC.lock().unwrap_or_else(|e| e.into_inner());
            let event = match listen(&app, session, lang.as_deref(), tx, &rx) {
                Ok(reason) => Event::Stopped { reason },
                Err(p) => Event::Error(p),
            };
            emit(&app, session, event);
        };
        std::thread::Builder::new().name("dictee".into()).spawn(run).map(|_| ()).map_err(|e| format!("Impossible de lancer la dictée : {e}"))
    }

    pub fn stop(cancel: bool) {
        if let Some(tx) = CURRENT.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
            // fil déjà fini : le message est perdu, c'est voulu
            let _ = tx.send(if cancel { Msg::Cancel } else { Msg::Stop });
        }
    }

    fn emit(app: &AppHandle, session: u64, event: Event) {
        // seulement la fenêtre principale : la fenêtre web n'a pas à savoir ce qui est dicté
        let _ = app.emit_to("main", "dictation", Payload { session, event });
    }

    /// Rend le micro quoi qu'il arrive (erreur, arrêt…).
    struct Micro(SpeechRecognizer);
    impl Drop for Micro {
        fn drop(&mut self) {
            let _ = self.0.Close();
        }
    }

    /// Toute une écoute ; renvoie la raison de l'arrêt.
    fn listen(app: &AppHandle, session: u64, lang: Option<&str>, tx: Sender<Msg>, rx: &Receiver<Msg>) -> Result<&'static str, Problem> {
        // arrêt demandé avant d'avoir commencé
        if rx.try_recv().is_ok() {
            return Ok("user");
        }
        let tag = pick_language(lang, &languages()?).ok_or_else(Problem::language)?;
        let micro = Micro(SpeechRecognizer::Create(&Language::CreateLanguage(&HSTRING::from(tag.as_str()))?)?);
        let rec = &micro.0;
        let topic = SpeechRecognitionTopicConstraint::Create(SpeechRecognitionScenario::Dictation, &HSTRING::from("dictation"))?;
        rec.Constraints()?.Append(&topic)?;
        let compiled = wait_op(|| wait_winrt!(rec.CompileConstraintsAsync()?, 20))?;
        let status = compiled.Status()?;
        if status != SpeechRecognitionResultStatus::Success {
            Problem::from_status(status.0)?;
            return Ok("ended");
        }

        let ses = rec.ContinuousRecognitionSession()?;
        // refusé par certaines versions : la durée de Windows (20 s) est alors gardée
        let _ = ses.SetAutoStopSilenceTimeout(TimeSpan { Duration: SILENCE_SECS * 10_000_000 });

        // les évènements arrivent dans des fils de Windows : ils ne font qu'envoyer un message
        let a = app.clone();
        rec.HypothesisGenerated(&TypedEventHandler::<SpeechRecognizer, SpeechRecognitionHypothesisGeneratedEventArgs>::new(move |_, args| {
            let text = args.ok()?.Hypothesis()?.Text()?.to_string();
            emit(&a, session, Event::Hypothesis { text });
            Ok(())
        }))?;
        let a = app.clone();
        rec.RecognitionQualityDegrading(&TypedEventHandler::<SpeechRecognizer, SpeechRecognitionQualityDegradingEventArgs>::new(move |_, args| {
            if let Some(message) = quality_text(args.ok()?.Problem()?.0) {
                emit(&a, session, Event::Quality { message });
            }
            Ok(())
        }))?;
        let a = app.clone();
        ses.ResultGenerated(&TypedEventHandler::<SpeechContinuousRecognitionSession, SpeechContinuousRecognitionResultGeneratedEventArgs>::new(move |_, args| {
            let r = args.ok()?.Result()?;
            // « Rejected » : bruit, rien de compris
            let text = if r.Confidence()? == SpeechRecognitionConfidence::Rejected { String::new() } else { r.Text()?.to_string() };
            emit(&a, session, Event::Result { text });
            Ok(())
        }))?;
        ses.Completed(&TypedEventHandler::<SpeechContinuousRecognitionSession, SpeechContinuousRecognitionCompletedEventArgs>::new(move |_, args| {
            let _ = tx.send(Msg::Ended(args.ok()?.Status()?.0));
            Ok(())
        }))?;

        // arrêt demandé pendant la préparation : le micro n'est pas ouvert
        if rx.try_recv().is_ok() {
            return Ok("user");
        }
        wait_op(|| wait_winrt!(ses.StartAsync()?, 20))?;
        emit(app, session, Event::Listening { lang: tag });

        match rx.recv() {
            Ok(Msg::Ended(status)) => Problem::from_status(status),
            Ok(Msg::Cancel) => {
                let _ = wait_op(|| wait_winrt!(ses.CancelAsync()?, 5));
                Ok("user")
            }
            // « Stop » : Windows envoie encore la phrase en cours, puis « Completed »
            Ok(Msg::Stop) | Err(_) => {
                if wait_op(|| wait_winrt!(ses.StopAsync()?, 8)).is_ok() {
                    while let Ok(m) = rx.recv_timeout(Duration::from_secs(2)) {
                        if !matches!(m, Msg::Stop) {
                            break;
                        }
                    }
                }
                Ok("user")
            }
        }
    }

    /// Donne un type de retour aux `?` de `wait_winrt!`.
    fn wait_op<T>(f: impl FnOnce() -> ::windows::core::Result<T>) -> ::windows::core::Result<T> {
        f()
    }
}

#[cfg(not(windows))]
mod imp {
    use super::{Info, PLATFORM};
    use tauri::AppHandle;

    pub fn info() -> Info {
        Info { platform: PLATFORM, ..Default::default() }
    }
    pub fn start(_app: AppHandle, _session: u64, _lang: Option<String>) -> Result<(), String> {
        Err("La dictée de Notes n'existe que sous Windows.".into())
    }
    pub fn stop(_cancel: bool) {}
}

pub use imp::{info, start, stop};

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, to_value};

    fn langs(tags: &[&str]) -> Vec<Lang> {
        tags.iter().map(|t| Lang { tag: t.to_string(), name: t.to_string() }).collect()
    }

    #[test]
    fn langue_choisie() {
        let l = langs(&["en-US", "fr-CA", "fr-FR"]);
        assert_eq!(pick_language(None, &l).as_deref(), Some("fr-FR"));
        assert_eq!(pick_language(Some(""), &l).as_deref(), Some("fr-FR"));
        assert_eq!(pick_language(Some("EN-us"), &l).as_deref(), Some("en-US"));
        assert_eq!(pick_language(Some("fr-BE"), &l).as_deref(), Some("fr-CA"));
        // jamais une autre langue en douce
        assert_eq!(pick_language(Some("de-DE"), &l), None);
        assert_eq!(pick_language(None, &langs(&["en-US"])), None);
        assert_eq!(pick_language(None, &[]), None);
    }

    #[test]
    fn erreurs_expliquees() {
        let p = |c: u32| Problem::from_hresult(c as i32, "");
        assert_eq!((p(0x80045509).code, p(0x80045509).page), ("speech-off", Some("speech")));
        assert_eq!((p(0x80070005).code, p(0x80070005).page), ("mic-denied", Some("microphone")));
        // valeur de l'exemple de Microsoft : NoCaptureDevicesHResult = -1072845856
        assert_eq!(Problem::from_hresult(-1072845856, "").code, "no-mic");
        assert_eq!((p(0x8004503A).code, p(0x8004503A).page), ("language", Some("language")));
        assert_eq!(p(0x80072EE7).code, "network");
        let o = Problem::from_hresult(0x80004005_u32 as i32, "Erreur non spécifiée.");
        assert_eq!(o.message, "La dictée de Windows s'est arrêtée : Erreur non spécifiée (code 0x80004005).");
        assert_eq!(Problem::from_status(0), Ok("ended"));
        assert_eq!(Problem::from_status(7), Ok("silence"));
        assert_eq!(Problem::from_status(9).unwrap_err().code, "network");
        assert_eq!(Problem::from_status(10).unwrap_err().page, Some("microphone"));
        assert_eq!(Problem::from_status(99).unwrap_err().code, "other");
        assert!(quality_text(0).is_none() && quality_text(2).is_some());
        // chaque page citée s'ouvre, et rien d'autre
        for page in ["microphone", "speech", "language"] {
            assert!(settings_uri(page).unwrap().starts_with("ms-settings:"));
        }
        for bad in ["", "sound", "ms-settings:privacy-speech", "https://exemple.fr", "calc.exe"] {
            assert_eq!(settings_uri(bad), None);
        }
    }

    /// Forme exacte reçue par `dictee.js` (et par les fausses commandes des tests de l'interface).
    #[test]
    fn evenements_pour_l_interface() {
        let ev = |event| to_value(Payload { session: 7, event }).unwrap();
        assert_eq!(ev(Event::Listening { lang: "fr-FR".into() }), json!({ "session": 7, "kind": "listening", "lang": "fr-FR" }));
        assert_eq!(ev(Event::Hypothesis { text: "bon".into() }), json!({ "session": 7, "kind": "hypothesis", "text": "bon" }));
        assert_eq!(ev(Event::Result { text: "bonjour".into() }), json!({ "session": 7, "kind": "result", "text": "bonjour" }));
        assert_eq!(ev(Event::Stopped { reason: "silence" }), json!({ "session": 7, "kind": "stopped", "reason": "silence" }));
        assert_eq!(
            ev(Event::Error(Problem::new("no-mic", "Aucun micro", None))),
            json!({ "session": 7, "kind": "error", "code": "no-mic", "message": "Aucun micro" })
        );
        let i = Info { platform: "windows", supported: true, languages: langs(&["fr-FR"]), problem: None };
        assert_eq!(to_value(i).unwrap(), json!({ "platform": "windows", "supported": true, "languages": [{ "tag": "fr-FR", "name": "fr-FR" }] }));
    }
}
