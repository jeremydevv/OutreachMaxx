//! Known university listings. The Go registry supplies constant selectors, never
//! taken from a user or website. Do not fall back to document-wide matching.
use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Layout {
    host: String,
    card: String,
    name: String,
    title: String,
    interests: String,
}

static NEXT: LazyLock<Selector> =
    LazyLock::new(|| selector("a[rel~=next][href], li.pager__item--next a[href]"));

fn unique(el: ElementRef<'_>, selector: &Selector) -> Option<String> {
    let mut matches = el.select(selector);
    let s = content(matches.next()?).0;
    (!s.is_empty() && matches.next().is_none()).then_some(s)
}

// Berkeley lists research interests and the teaching schedule in one paragraph.
// Only accept links on the line explicitly labelled Research Interests.
fn research_link(item: ElementRef<'_>) -> bool {
    for element in item.prev_siblings().filter_map(ElementRef::wrap) {
        match element.value().name() {
            "br" => return false,
            "strong" => return norm(&content(element).0) == "research interests",
            _ => {}
        }
    }
    false
}

fn trusted_domain(host: &str, domain: &str) -> bool {
    if host == domain || host.ends_with(&format!(".{domain}")) {
        return true;
    }
    let suffix = match host {
        "www2.eecs.berkeley.edu" => "berkeley.edu",
        "www.ai.northwestern.edu" => "northwestern.edu",
        _ => return false,
    };
    domain.ends_with(&format!(".{suffix}"))
}

pub(super) fn read(html: &Html, page: &Page, layout: &Layout) -> Extraction {
    if layout.host != page.host || page.kind != "campus" {
        return Extraction::default();
    }
    let card = selector(&layout.card);
    let name = selector(&layout.name);
    let title = selector(&layout.title);
    let interests = selector(&layout.interests);
    let mut result = Extraction {
        more: html.select(&NEXT).next().is_some(),
        ..Default::default()
    };
    for el in html.select(&card).take(300) {
        if el.select(&card).next().is_some() {
            continue;
        }
        let Some(person) = unique(el, &name) else {
            continue;
        };
        let Some(role) = unique(el, &title) else {
            continue;
        };
        result.recognized = true;
        let role_key = norm(&role);
        let full = norm(&person);
        let id = full.strip_prefix("dr ").unwrap_or(&full);
        if id.split_whitespace().count() < 2
            || person.len() > 160
            || role.len() > 280
            || uncertain_title(&role_key)
            || !page.roles.iter().any(|r| contains(&role_key, &norm(r)))
        {
            continue;
        }
        let (_, addresses) = content(el);
        if addresses.len() != 1 {
            continue;
        }
        let Some(email) = addresses.into_iter().next() else {
            continue;
        };
        let Some((local, domain)) = email.split_once('@') else {
            continue;
        };
        if GENERIC.is_match(local) || !trusted_domain(&page.host, domain) {
            continue;
        }
        // Keep only research text from the current card. Some directories mix
        // phone, office, email and research interests in one paragraph.
        let research = el
            .select(&interests)
            .filter(|item| layout.host != "www2.eecs.berkeley.edu" || research_link(*item))
            .take(12)
            .flat_map(|item| {
                item.descendants().filter_map(|text| {
                    let s = text.value().as_text()?.trim();
                    if (s.len() < 3 && !matches!(s, "AI" | "ML" | "CS"))
                        || s.contains('@')
                        || s.contains("://")
                        || s.chars().filter(char::is_ascii_digit).count() > 5
                        || text.ancestors().filter_map(ElementRef::wrap).any(ignored)
                    {
                        return None;
                    }
                    Some(s)
                })
            })
            .collect::<Vec<_>>()
            .join(" ");
        let research = research.split_whitespace().collect::<Vec<_>>().join(" ");
        let email_confirmed = owned(domain, &email, &person);
        result.rows.push(Record {
            name: person,
            role,
            email,
            role_confirmed: true,
            email_confirmed,
            text: research.chars().take(2400).collect(),
            specialty: String::new(),
        });
    }
    result
}
