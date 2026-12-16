use super::*;

fn profile(body: &str) -> Page {
    Page {
        name: "Jordan Reed".into(),
        org: "Example University".into(),
        roles: vec!["Professor".into()],
        html: body.into(),
        host: "science.example.edu".into(),
        kind: "profile".into(),
        layout: None,
    }
}
const GOOD: &str = "<article><h1>Jordan Reed · Assistant Professor</h1><p>Example University, water quality</p><a href='mailto:jordan.reed@example.edu?subject=topic'>Email</a></article>";
#[test]
fn preserves_a_unique_visible_mailto_and_title() {
    let rows = extract(&profile(GOOD));
    assert_eq!(rows.len(), 1);
    let r = &rows[0];
    assert_eq!(r.email, "jordan.reed@example.edu");
    assert!(r.email_confirmed && r.role_confirmed);
    assert!(r.text.contains("water quality"));
}
#[test]
fn ignores_hidden_content_and_navigation() {
    for hidden in [
        "hidden",
        "aria-hidden='true'",
        "style='display:none'",
        "style='VISIBILITY: hidden'",
    ] {
        let body = GOOD.replace("<a ", &format!("<a {hidden} "));
        assert!(extract(&profile(&body)).is_empty());
        assert!(extract(&profile(&format!("<div {hidden}>{GOOD}</div>"))).is_empty());
    }
    let text=GOOD.replace("</article>","<footer>other@example.edu</footer><script>other@example.edu</script><nav>former staff</nav></article>");
    assert_eq!(extract(&profile(&text)).len(), 1);
}
#[test]
fn rejects_staff_lists_and_contradictory_attribution() {
    for (a, b) in [
        ("jordan.reed@example.edu", "other.reed@example.edu"),
        ("jordan.reed@example.edu", "freed@example.edu"),
        ("jordan.reed@example.edu", "office@example.edu"),
        ("jordan.reed@example.edu", "jordan.reed@wrong.edu"),
        ("jordan.reed@example.edu", "jordan.reed@example.edu.net"),
        ("Example University", "Some College"),
        ("Jordan Reed", "Jordan Reedman"),
        ("<a ", "unrelated@example.edu <a "),
        ("<h1>", "<h2>Professor Alex Carter</h2><h1>"),
        ("Assistant Professor", "Professor Emeritus"),
        ("Assistant Professor", "Former professor"),
        ("Assistant Professor", "Retired Professor"),
        ("Assistant Professor", "Professional"),
        ("<h1>", "<div>"),
        ("Assistant Professor", "Professor's assistant"),
    ] {
        let text = GOOD.replace(a, b);
        let r = extract(&profile(&text));
        assert!(
            r.is_empty() || !r[0].role_confirmed,
            "incorrectly confirmed {b}"
        );
    }
}
#[test]
fn siblings_cannot_supply_role_address_or_topic() {
    let text = GOOD
        .replace("Assistant Professor", "Research associate")
        .replace("water quality", "robots");
    let text =
        format!("{text}<article><h2>Professor Taylor Reed</h2><p>water quality</p></article>");
    assert!(extract(&profile(&text)).is_empty());
    let text=GOOD.replace("</article>","</article><article><h2>Professor Alex Reed</h2>Example University, areed@example.edu</article>");
    let rows = extract(&profile(&text));
    assert_eq!(rows.len(), 1);
    assert!(!rows[0].text.contains("Alex"));
    assert!(extract(&profile(&format!("{GOOD}{GOOD}"))).is_empty());
}
#[test]
fn weak_role_reference_never_approves_automatically() {
    let s = GOOD
        .replace(" · Assistant Professor", "")
        .replace("water quality", "works with a professor of water quality");
    let rows = extract(&profile(&s));
    assert!(rows.iter().all(|r| !r.role_confirmed));
}
#[test]
fn international_names_and_diacritics_match() {
    let mut p = profile(
        &GOOD
            .replace("Jordan Reed", "Zoë García")
            .replace("jordan.reed", "zoe.garcia"),
    );
    p.name = "Zoe Garcia".into();
    assert_eq!(extract(&p).len(), 1);
}
#[test]
fn trusted_directory_markup_still_needs_a_person_for_approval() {
    let mut p = profile(
        "<div class='card'><div class='emp-name'>Jordan Reed</div><p class='emp-title'>Assistant Professor</p><p>Specialty: Water quality</p><a href='mailto:jreed@ufl.edu'>Email</a></div>",
    );
    p.kind = "ifas".into();
    assert!(extract(&p).is_empty());
    p.host = "directory.ifas.ufl.edu".into();
    let r = extract(&p);
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].specialty, "Water quality");
    assert!(r[0].role_confirmed && r[0].email_confirmed);
    let orig = p.html.clone();
    for alias in ["programdesk", "unknown52", "other.reed"] {
        p.html = orig.replace("jreed", alias);
        assert!(extract(&p).iter().all(|r| !r.email_confirmed));
    }
    for (a, b) in [
        ("jreed", "info"),
        ("ufl.edu", "other.edu"),
        ("Assistant Professor", "Professor Emerita"),
        ("Jordan Reed", "Jordan"),
        (
            "Jordan Reed",
            "Jordan Reed</div><div class='emp-name'>Alex Carter",
        ),
    ] {
        p.html = orig.replace(a, b);
        assert!(extract(&p).is_empty());
    }
}
#[test]
fn scholars_respects_heading_boundaries() {
    let mut p = profile(
        "<h3 class='wp-block-heading'>Jordan Reed, Ph.D.</h3><p>Associate Professor</p><ul><li>jreed@ufl.edu</li></ul><p>coastal science</p><h3 class='wp-block-heading'>Alex Kim</h3><p>Professor</p><ul><li>alias3@ufl.edu</li></ul><p>water quality</p>",
    );
    p.kind = "scholars".into();
    p.host = "universityscholars.med.ufl.edu".into();
    let rows = extract(&p);
    assert_eq!(rows.len(), 2);
    assert!(rows[0].email_confirmed && !rows[1].email_confirmed);
    assert!(!rows[0].text.contains("water quality"));
    assert!(!rows[1].text.contains("coastal science"));
    p.html = p.html.replace("jreed@ufl.edu", "no email");
    let r = extract(&p);
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].name, "Alex Kim");
}
#[test]
fn bounded_pages() {
    let p = profile(&"a".repeat(2_000_001));
    assert!(extract(&p).is_empty());
    let nested = format!("{}{}{}", "<div>".repeat(512), GOOD, "</div>".repeat(512));
    assert!(extract(&profile(&nested)).is_empty());
}

#[test]
fn rejects_partial_mailbox_matches_in_contact_links() {
    for malformed in [
        "jordan.reed@example.edu/555-0100",
        "jordan.reed@example.edu/other",
        "jordan.reed@example.edu#staff",
        "unrelated:jordan.reed@example.edu",
        "jordan.reed@example.edu,other@example.edu",
        "jordan.reed@example.edu;contact",
    ] {
        assert!(
            extract(&profile(
                &GOOD.replace("jordan.reed@example.edu", malformed)
            ))
            .is_empty()
        );
    }
    let valid = GOOD.replace(
        "mailto:jordan.reed@example.edu",
        "MAILTO: jordan.reed@example.edu ",
    );
    assert_eq!(extract(&profile(&valid)).len(), 1);
}
