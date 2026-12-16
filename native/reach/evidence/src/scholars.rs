//! UF College of Medicine lists a participant, title, contact list and
//! research description as siblings, separated by a new h3 per participant.
use super::*;
static PEOPLE: LazyLock<Selector> = LazyLock::new(|| selector("h3.wp-block-heading"));

pub(super) fn read(doc: &Html, page: &Page) -> Vec<Record> {
    if page.host != "universityscholars.med.ufl.edu" {
        return vec![];
    }
    doc.select(&PEOPLE)
        .take(500)
        .filter_map(|h| {
            let raw = content(h).0;
            let name = raw.split(',').next()?.trim().to_string();
            if name.len() > 160 || norm(&name).split_whitespace().count() < 2 {
                return None;
            }
            let mut siblings = h
                .next_siblings()
                .filter_map(ElementRef::wrap)
                .take_while(|el| matches!(el.value().name(), "p" | "ul"))
                .take(8);
            let title = siblings.next()?;
            if title.value().name() != "p" {
                return None;
            }
            let title = content(title).0;
            let role_text = norm(&title);
            if uncertain_title(&role_text) {
                return None;
            }
            let role = page
                .roles
                .iter()
                .find(|r| contains(&role_text, &norm(r)))?
                .clone();
            let mut addresses = BTreeSet::new();
            let mut descriptions = Vec::new();
            for el in siblings {
                let (visible, emails) = content(el);
                if el.value().name() == "p" && emails.is_empty() {
                    descriptions.push(visible)
                }
                addresses.extend(emails);
            }
            if addresses.len() != 1 {
                return None;
            }
            let email = addresses.into_iter().next()?;
            if !attributable(&page.host, &email, &norm(&name), true) {
                return None;
            }
            let text = format!("{name} {title} {}", descriptions.join(" "));
            if text.len() > 12000 {
                return None;
            }
            // A heading and a unique contact link give stronger evidence than
            // page-level text. Non-name aliases still require individual review.
            let email_confirmed = owned(&page.host, &email, &name);
            Some(Record {
                name,
                email,
                role,
                role_confirmed: true,
                email_confirmed,
                text,
                specialty: String::new(),
            })
        })
        .collect()
}
