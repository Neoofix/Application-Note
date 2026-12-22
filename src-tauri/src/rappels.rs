//! Rappels sur les notes : « Rappelle-moi cette note demain à 9 h ».
//!
//! Le rappel est gardé dans la note (`remind`, dans data.json). Un fil de `main.rs` appelle
//! `due` toutes les 20 secondes : chaque rappel arrivé à l'heure est renvoyé (notification du
//! système + message dans Notes), puis retiré, ou avancé au jour / à la semaine suivante s'il
//! se répète. Un rappel passé pendant que Notes était fermée part au lancement suivant
//! (marqué « manqué »).
//!
//! La répétition ajoute ici 24 h ou 7 jours, sans connaître le fuseau de l'ordinateur ; au
//! changement d'heure (été / hiver), l'interface remet le rappel suivant à la bonne heure
//! (`nextReminder` de rappels.js).

use serde::{Deserialize, Serialize};

use crate::store::Note;

const DAY: i64 = 86_400_000;
/// Au-delà de ce retard, le rappel est dit « manqué » (Notes était fermée ou l'ordinateur en veille).
const LATE: i64 = 90_000;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// Date du rappel (ms depuis 1970, UTC).
    pub at: i64,
    /// Répétition : "day" (chaque jour) ou "week" (chaque semaine).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat: Option<String>,
}

impl Reminder {
    /// Rappel vérifié : répétition connue, date plausible.
    pub fn new(at: i64, repeat: Option<String>) -> Result<Reminder, String> {
        let repeat = repeat.filter(|r| !r.is_empty());
        if repeat.as_deref().is_some_and(|r| r != "day" && r != "week") {
            return Err("Répétition inconnue.".into());
        }
        // entre 2000 et 2200
        if !(946_684_800_000..7_258_118_400_000).contains(&at) {
            return Err("Cette date n'est pas valable.".into());
        }
        Ok(Reminder { at, repeat })
    }

    fn step(&self) -> Option<i64> {
        match self.repeat.as_deref() {
            Some("day") => Some(DAY),
            Some("week") => Some(7 * DAY),
            _ => None,
        }
    }
}

/// Rappel arrivé à l'heure.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fired {
    pub id: u64,
    pub title: String,
    /// Heure prévue (ms).
    pub at: i64,
    /// Parti en retard (Notes était fermée…).
    pub missed: bool,
    /// Prochain rappel s'il se répète.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next: Option<i64>,
}

/// Rappels arrivés à l'heure `now` : retirés des notes, ou avancés s'ils se répètent
/// (une seule fois, même si plusieurs jours ont été manqués).
pub fn due(notes: &mut [Note], now: i64) -> Vec<Fired> {
    let mut fired = Vec::new();
    for n in notes.iter_mut() {
        let Some(r) = n.remind.as_mut() else { continue };
        if r.at > now {
            continue;
        }
        let at = r.at;
        let next = r.step().map(|s| {
            // prochaine occurrence après maintenant
            let late = now - at;
            at + (late / s + 1) * s
        });
        match next {
            Some(t) => r.at = t,
            None => n.remind = None,
        }
        let title = n.title.trim();
        fired.push(Fired {
            id: n.id,
            title: if title.is_empty() { "Sans titre".into() } else { title.to_string() },
            at,
            missed: now - at > LATE,
            next,
        });
    }
    fired
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: u64, remind: Option<Reminder>) -> Note {
        let mut n: Note = serde_json::from_value(serde_json::json!({ "id": id, "title": format!("Note {id}") })).unwrap();
        n.remind = remind;
        n
    }

    const T: i64 = 1_800_000_000_000;

    #[test]
    fn rappel_simple_puis_retire() {
        let mut notes = vec![note(1, Some(Reminder::new(T, None).unwrap())), note(2, None)];
        assert!(due(&mut notes, T - 1).is_empty());
        let f = due(&mut notes, T + 1000);
        assert_eq!(f.len(), 1);
        assert_eq!(f[0].id, 1);
        assert!(!f[0].missed);
        assert!(notes[0].remind.is_none());
        assert!(due(&mut notes, T + 5000).is_empty());
    }

    #[test]
    fn rappel_repete_et_manque() {
        let mut notes = vec![note(1, Some(Reminder::new(T, Some("day".into())).unwrap()))];
        // Notes fermée pendant trois jours et demi : un seul rappel, marqué manqué
        let f = due(&mut notes, T + 3 * DAY + DAY / 2);
        assert_eq!(f.len(), 1);
        assert!(f[0].missed);
        assert_eq!(notes[0].remind.as_ref().unwrap().at, T + 4 * DAY);
        assert_eq!(f[0].next, Some(T + 4 * DAY));
        let mut w = vec![note(3, Some(Reminder::new(T, Some("week".into())).unwrap()))];
        due(&mut w, T);
        assert_eq!(w[0].remind.as_ref().unwrap().at, T + 7 * DAY);
    }

    #[test]
    fn rappel_verifie() {
        assert!(Reminder::new(T, Some("mois".into())).is_err());
        assert!(Reminder::new(0, None).is_err());
        assert_eq!(Reminder::new(T, Some(String::new())).unwrap().repeat, None);
        // gardé dans data.json, absent quand il n'y en a pas
        let n = note(1, Some(Reminder::new(T, Some("week".into())).unwrap()));
        let json = serde_json::to_string(&n).unwrap();
        assert!(json.contains(r#""remind":{"at":1800000000000,"repeat":"week"}"#));
        assert!(!serde_json::to_string(&note(2, None)).unwrap().contains("remind"));
    }
}
