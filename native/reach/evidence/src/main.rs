//! Local, stateless evidence extractor. One line in and one line out per university page.
//! No file, credential, or network access is needed to parse a page.
mod campus;
mod scholars;
#[cfg(test)]
mod tests;
use ego_tree::iter::Edge;
use regex::Regex;
use scraper::{ElementRef, Html, Selector};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use std::io::{self, BufRead, Read, Write};
use std::sync::LazyLock;
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Page {
    html: String,
    host: String,
    name: String,
    org: String,
    kind: String,
    roles: Vec<String>,
    layout: Option<campus::Layout>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Record {
    name: String,
    email: String,
    role: String,
    role_confirmed: bool,
    email_confirmed: bool,
    text: String,
    specialty: String,
}

fn selector(s: &str) -> Selector {
    Selector::parse(s).expect("constant selector")
}
static CARD: LazyLock<Selector> = LazyLock::new(|| selector(".col, .card"));
static EMPLOYEE: LazyLock<Selector> = LazyLock::new(|| selector(".emp-name"));
static TITLE: LazyLock<Selector> = LazyLock::new(|| selector(".emp-title"));
static JOB: LazyLock<Selector> =
    LazyLock::new(|| selector("[itemprop=jobTitle],.emp-title,.job-title,.position-title"));
static HEADING: LazyLock<Selector> = LazyLock::new(|| {
    selector("h1,h2,h3,h4,h5,h6,[itemprop=name],.name,.person-name,.faculty-name")
});
static BLOCK: LazyLock<Selector> = LazyLock::new(|| {
    selector(
        "article,li,tr,[itemtype$='/Person'],.person,.faculty-member,.profile,.member,.card,.team-member",
    )
});
static ADDRESS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)[a-z0-9._%+'-]{1,64}@[a-z0-9.-]{1,250}\.[a-z]{2,24}\b").unwrap()
});
static INACTIVE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"\b(retired|deceased|emeritus|emerita|previously|formerly|former|in memoriam|past members?|alumni)\b",
    )
    .unwrap()
});
static INDIRECT_ROLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(?:assistant|secretary|aide) (?:for|to) (?:the |a )?(?:professor|director)|\bprofessor s (?:assistant|student|aide)|\bnot (?:an? )?(?:professor|director)\b").unwrap()
});
static HISTORICAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(?:19|20)\d{2}\s+(?:to\s+)?(?:19|20)\d{2}\b").unwrap());
static INDIRECT_TITLE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(?:student|mentee|advisee|secretary|assistant to|advisor|advised|supervised|mentored|hosted|supervisor|host) (?:of |to |by |for |the )*(?:assistant |associate |visiting |full )?(?:professor|director)\b").unwrap()
});
fn uncertain_title(title: &str) -> bool {
    INACTIVE.is_match(title)
        || INDIRECT_ROLE.is_match(title)
        || HISTORICAL.is_match(title)
        || INDIRECT_TITLE.is_match(title)
}
static GENERIC: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r"^(admin|office|contact|help|support|webmaster|admissions|department|media|news|press|faculty|info|enquiries|lab|research|team|general|directory|mail|hello|noreply)([._+-]|$)").unwrap()
});

fn norm(input: &str) -> String {
    let s: String = input
        .nfkd()
        .filter(|ch| !is_combining_mark(*ch))
        .flat_map(char::to_lowercase)
        .map(|ch| if ch.is_alphanumeric() { ch } else { ' ' })
        .collect();
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}
fn contains(text: &str, word: &str) -> bool {
    !word.is_empty() && format!(" {text} ").contains(&format!(" {word} "))
}
fn ignored(el: ElementRef<'_>) -> bool {
    matches!(
        el.value().name(),
        "script" | "style" | "noscript" | "template" | "svg" | "footer" | "nav" | "head" | "iframe"
    ) || el.attr("hidden").is_some()
        || el.attr("aria-hidden") == Some("true")
        || el.attr("style").is_some_and(|s| {
            let s = s.replace(' ', "").to_ascii_lowercase();
            s.contains("display:none") || s.contains("visibility:hidden")
        })
}
fn content(el: ElementRef<'_>) -> (String, BTreeSet<String>) {
    let mut pieces = Vec::new();
    let mut emails = BTreeSet::new();
    // Exclude hidden descendants including mailto links. Bound the amount of text retained.
    if el.ancestors().filter_map(ElementRef::wrap).any(ignored) {
        return Default::default();
    }
    let mut length = 0;
    let mut hidden = None;
    for step in el.traverse() {
        let node = match step {
            Edge::Open(n) if hidden.is_none() => n,
            Edge::Close(n) if hidden == Some(n.id()) => {
                hidden = None;
                continue;
            }
            _ => continue,
        };
        if ElementRef::wrap(node).is_some_and(ignored) {
            hidden = Some(node.id());
            continue;
        }
        if let Some(text) = node.value().as_text() {
            let text = text.trim();
            if text.is_empty() {
                continue;
            }
            length += text.len();
            if length > 50_000 {
                return Default::default();
            }
            pieces.push(text);
        } else if let Some(node) = ElementRef::wrap(node)
            && let Some(href) = node.attr("href").map(str::trim)
            && href
                .get(..7)
                .is_some_and(|s| s.eq_ignore_ascii_case("mailto:"))
        {
            // A mailto link is a structured field. A substring match could
            // silently strip a phone number, another recipient or a path.
            let to = href[7..].split('?').next().unwrap_or_default().trim();
            if !to.is_empty() {
                if !ADDRESS.find(to).is_some_and(|m| m.as_str() == to) {
                    return Default::default();
                }
                emails.insert(to.to_ascii_lowercase());
            }
        }
    }
    let text = pieces
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    for m in ADDRESS.find_iter(&text) {
        emails.insert(m.as_str().to_ascii_lowercase());
    }
    (text, emails)
}

fn attributable(host: &str, email: &str, name: &str, direct: bool) -> bool {
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    if GENERIC.is_match(local) || !(host == domain || host.ends_with(&format!(".{domain}"))) {
        return false;
    }
    if direct {
        return domain == "ufl.edu" || domain.ends_with(".ufl.edu");
    }
    let parts = name.split_whitespace().collect::<Vec<_>>();
    if parts.len() < 2 {
        return false;
    }
    let first = parts[0];
    let last = parts[parts.len() - 1];
    // An address and surname appearing somewhere on the same page are insufficient.
    let local = norm(local).replace(' ', "");
    let local = local.trim_end_matches(|ch: char| ch.is_ascii_digit());
    let initial = first.chars().next().unwrap();
    last.chars().count() > 1
        && [
            format!("{first}{last}"),
            format!("{initial}{last}"),
            format!("{last}{first}"),
            format!("{last}{initial}"),
            parts.join(""),
            format!(
                "{first}{}{last}",
                parts[1..parts.len() - 1]
                    .iter()
                    .filter_map(|p| p.chars().next())
                    .collect::<String>()
            ),
        ]
        .iter()
        .any(|s| s == local)
}

fn owned(host: &str, email: &str, raw: &str) -> bool {
    let canonical = norm(raw);
    let name = canonical.strip_prefix("dr ").unwrap_or(&canonical);
    if attributable(host, email, name, false) {
        return true;
    }
    // German transliterations must come from a matching accented name on the
    // page. Never manufacture or suggest an address.
    let alt = raw
        .to_lowercase()
        .replace('ä', "ae")
        .replace('ö', "oe")
        .replace('ü', "ue")
        .replace('ß', "ss");
    let alt = norm(&alt);
    alt != canonical && attributable(host, email, alt.strip_prefix("dr ").unwrap_or(&alt), false)
}

// A local part such as jreed cannot distinguish two people in one card.
fn ambiguous(text: &str, canonical: &str) -> bool {
    let mut parts = canonical.split_whitespace();
    let Some(first) = parts.next() else {
        return true;
    };
    let Some(last) = parts.next_back() else {
        return true;
    };
    let remaining = text.replace(canonical, " ");
    let mut prior = "";
    for word in remaining.split_whitespace() {
        if word == last && prior.chars().next() == first.chars().next() {
            return true;
        }
        prior = word;
    }
    false
}

fn check(page: &Page, el: ElementRef<'_>, direct: bool) -> Option<Record> {
    let (text, addresses) = content(el);
    if addresses.len() != 1 {
        return None;
    }
    let email = addresses.into_iter().next()?;
    let (name, title, specialty) = if direct {
        let mut names = el.select(&EMPLOYEE);
        let name = content(names.next()?).0;
        if names.next().is_some() {
            return None;
        }
        let title = content(el.select(&TITLE).next()?).0;
        let specialty = el
            .descendants()
            .find_map(|node| {
                let value = node.value().as_text()?.trim().strip_prefix("Specialty:")?;
                if value.contains('@') || node.ancestors().filter_map(ElementRef::wrap).any(ignored)
                {
                    return None;
                }
                Some(value)
            })
            .unwrap_or_default()
            .trim()
            .chars()
            .take(300)
            .collect();
        (name, title, specialty)
    } else {
        (page.name.trim().to_string(), String::new(), String::new())
    };
    let canonical = norm(&name);
    let clean = norm(&text);
    if name.len() > 160
        || canonical.split_whitespace().count() < 2
        || !contains(&clean, &canonical)
        || (direct && !attributable(&page.host, &email, &canonical, true))
        || (!direct && !owned(&page.host, &email, &name))
    {
        return None;
    }
    let mut anchored = direct;
    if !direct {
        if !contains(&clean, &norm(&page.org)) {
            return None;
        }
        let headings: Vec<_> = el
            .select(&HEADING)
            .take(17)
            .map(|h| norm(&content(h).0))
            .collect();
        if headings.len() > 16 {
            return None;
        }
        anchored = headings.iter().any(|h| contains(h, &canonical));
        // Never infer ownership across a roster or using a publication's byline alone.
        if !anchored
            || ambiguous(&clean, &canonical)
            || headings.iter().any(|h| {
                !contains(h, &canonical)
                    && (h.contains("professor")
                        || h.starts_with("dr ")
                        || h.starts_with("student "))
            })
            || INACTIVE.is_match(&clean)
        {
            return None;
        }
    }
    let role_text = if direct { norm(&title) } else { clean.clone() };
    if INACTIVE.is_match(&role_text)
        || INDIRECT_ROLE.is_match(&role_text)
        || (direct && uncertain_title(&role_text))
    {
        return None;
    }
    let role = page.roles.iter().find(|r| contains(&role_text, &norm(r)))?;
    let role_confirmed = anchored
        && (direct
            || el.select(&HEADING).any(|h| {
                let header = norm(&content(h).0);
                contains(&header, &canonical)
                    && contains(&header, &norm(role))
                    && !uncertain_title(&header)
            })
            || el.select(&JOB).count() == 1
                && el.select(&JOB).any(|v| {
                    let title = norm(&content(v).0);
                    contains(&title, &norm(role)) && !uncertain_title(&title)
                }));
    let email_confirmed = !direct || owned(&page.host, &email, &name);
    Some(Record {
        name,
        email,
        role: if direct { title } else { role.clone() },
        role_confirmed,
        email_confirmed,
        text: text.chars().take(12000).collect(),
        specialty,
    })
}
#[derive(Default, Serialize)]
struct Extraction {
    rows: Vec<Record>,
    more: bool,
    recognized: bool,
}
#[cfg(test)]
fn extract(page: &Page) -> Vec<Record> {
    extract_page(page).rows
}
fn extract_page(page: &Page) -> Extraction {
    if page.html.len() > 2_000_000
        || page.roles.len() > 24
        || page.html.matches('<').take(60_001).count() > 60_000
    {
        return Extraction::default();
    }
    let html = Html::parse_document(&page.html);
    // Keep selector walks and output bounded even for deeply nested, malformed HTML.
    let mut depth = 0usize;
    for step in html.tree.root().traverse() {
        match step {
            Edge::Open(_) => depth += 1,
            Edge::Close(_) => depth -= 1,
        }
        if depth > 128 {
            return Extraction::default();
        }
    }
    if let Some(layout) = &page.layout {
        return campus::read(&html, page, layout);
    }
    Extraction {
        rows: extract_rows(&html, page),
        more: false,
        recognized: true,
    }
}
fn extract_rows(html: &Html, page: &Page) -> Vec<Record> {
    if page.kind == "scholars" {
        return scholars::read(html, page);
    }
    let mut out = Vec::new();
    if page.kind == "ifas" {
        if page.host != "directory.ifas.ufl.edu" {
            return out;
        }
        for el in html.select(&CARD).take(500) {
            if el.select(&CARD).next().is_some() {
                continue;
            }
            if let Some(row) = check(page, el, true) {
                out.push(row)
            }
        }
    } else if matches!(page.kind.as_str(), "lab" | "profile" | "paper") {
        // Find the smallest enclosing person card. Never join siblings or fall back
        // to the entire document after a multi-person layout failed validation.
        let mut independent = false;
        for el in html.select(&BLOCK).take(300) {
            if el.select(&HEADING).next().is_none() {
                continue;
            }
            independent = true;
            if el
                .select(&BLOCK)
                .any(|e| e.select(&HEADING).next().is_some())
            {
                continue;
            }
            if let Some(row) = check(page, el, false) {
                out.push(row)
            }
        }
        if !independent && let Some(row) = check(page, html.root_element(), false) {
            out.push(row)
        }
        if out.len() > 1 {
            out.clear()
        }
    }
    out
}

fn main() -> io::Result<()> {
    let stdin = io::stdin();
    let mut reader = stdin.lock();
    let mut out = io::BufWriter::new(io::stdout().lock());
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let n = std::io::Read::by_ref(&mut reader)
            .take(14_000_000)
            .read_until(b'\n', &mut buf)?;
        if n == 0 {
            return Ok(());
        }
        if buf.last() != Some(&b'\n') {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let page: Page = serde_json::from_slice(&buf)?;
        serde_json::to_writer(&mut out, &extract_page(&page))?;
        out.write_all(b"\n")?;
        out.flush()?;
    }
}
