package main

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const pageSize = 12
const freshness = 24 * time.Hour

type lead struct {
	Name, Org, ORCID, ID, Title, Kind, Region, City, Department, PaperURL string
}
type listing struct {
	People []lead
	More   bool
}
type institution struct {
	ID      string
	Name    string `json:"display_name"`
	Country string `json:"country_code"`
}
type author struct {
	Name  string `json:"display_name"`
	ID    string
	ORCID string
	Orgs  []institution `json:"last_known_institutions"`
}
type authorship struct {
	Author       author
	Institutions []institution
}

var articleURL = regexp.MustCompile(`^https://openalex\.org/W\d+$`)
var articleDOI = regexp.MustCompile(`^10\.\d{4,9}/[A-Za-z0-9._();:/-]{1,220}$`)

func paperLink(id string) string {
	if articleURL.MatchString(id) {
		return id
	}
	if articleDOI.MatchString(id) {
		return "https://doi.org/" + id
	}
	return ""
}

var authorID = regexp.MustCompile(`^https://openalex\.org/(A\d+)$`)
var identity = regexp.MustCompile(`^(?:https?://orcid\.org/)?(\d{4}-\d{4}-\d{4}-[\dX]{4})$`)

func identifier(s string) string {
	if m := identity.FindStringSubmatch(s); m != nil {
		return m[1]
	}
	return ""
}
func matchesOrg(name, org string) bool {
	if org == "" {
		return true
	}
	if strings.EqualFold(org, "uf") {
		org = "University of Florida"
	}
	return has(clean(name), org)
}
func isUF(org string) bool { return clean(org) == "university of florida" || clean(org) == "uf" }
func (q *search) query() string {
	// A narrow keyword or topic is a useful index seed. Validate all remaining
	// constraints against the individual record, not an institution-wide match.
	if len(q.targets) > 0 {
		return strings.Join(q.targets, " OR ")
	}
	if len(q.keywords) > 0 {
		return strings.Join(q.keywords, " OR ")
	}
	return strings.Join(q.topics, " OR ")
}
func (e *engine) openAlex(ctx context.Context, org string, index int) (listing, error) {
	named := len(e.q.targets) > 0
	params := url.Values{"page": {strconv.Itoa(index + 1)}, "per_page": {strconv.Itoa(pageSize)}}
	terms := e.q.query()
	endpoint := "works"
	school := ""
	if named {
		endpoint = "authors"
		params.Set("select", "id,display_name,orcid,last_known_institutions")
	} else {
		params.Set("select", "id,title,authorships")
		var err error
		school, err = e.school(ctx, org)
		if err != nil {
			return listing{}, err
		}
		if school != "" {
			params.Set("filter", "institutions.id:"+school)
		} else if org != "" {
			// A department or free-form institution may not have an exact ID.
			terms = "(" + terms + ") AND " + org
		} else if usOnly(e.q) {
			params.Set("filter", "institutions.country_code:us")
		}
	}
	params.Set("search", terms)
	addr := "https://" + alex + "/" + endpoint + "?" + params.Encode()
	return cached(ctx, &e.memo, "index:"+hash(addr, clean(org)), func() (listing, time.Duration, error) {
		var response struct {
			Results []struct {
				author
				Title       string
				Authorships []authorship
			}
			Meta struct{ Count int }
		}
		if err := e.net.json(ctx, addr, &response); err != nil {
			return listing{}, 0, err
		}
		if response.Results == nil {
			return listing{}, 0, errSource
		}
		list := listing{More: len(response.Results) >= pageSize && (response.Meta.Count == 0 || response.Meta.Count > (index+1)*pageSize)}
		for _, work := range response.Results {
			contributors := work.Authorships
			if named {
				contributors = []authorship{{work.author, work.Orgs}}
			}
			for i, a := range contributors {
				if i >= 8 {
					break
				}
				if a.Author.Name == "" || len(a.Author.Name) > 160 {
					continue
				}
				for _, ins := range a.Institutions {
					if ins.Name == "" || len(ins.Name) > 200 || (school != "" && ins.ID != "https://openalex.org/"+school) || (school == "" && !matchesOrg(ins.Name, org)) {
						continue
					}
					code := identifier(a.Author.ORCID)
					if code == "" && !authorID.MatchString(a.Author.ID) {
						continue
					}
					list.People = append(list.People, lead{Name: a.Author.Name, Org: ins.Name, ORCID: code, ID: a.Author.ID, Title: truncate(work.Title, 260), PaperURL: paperLink(work.ID), Region: ins.Country})
					break
				}
			}
		}
		return list, listTTL(list), nil
	})
}
func listTTL(l listing) time.Duration {
	if len(l.People) == 0 {
		return 15 * time.Minute
	}
	return freshness
}
func (e *engine) crossref(ctx context.Context, org string, index int) (listing, error) {
	params := url.Values{"rows": {strconv.Itoa(pageSize)}, "offset": {strconv.Itoa(index * pageSize)}, "select": {"author,title,DOI"}}
	if len(e.q.targets) > 0 {
		params.Set("query.author", strings.Join(e.q.targets, " "))
	} else {
		params.Set("query", strings.Join(append(append([]string{}, e.q.keywords...), e.q.topics...), " "))
	}
	if org != "" {
		params.Set("query.affiliation", org)
	}
	addr := "https://" + cross + "/works?" + params.Encode()
	return cached(ctx, &e.memo, "index:"+addr, func() (listing, time.Duration, error) {
		var response struct {
			Message struct {
				Count int `json:"total-results"`
				Items []struct {
					DOI    string
					Title  []string
					Author []struct {
						Given, Family, ORCID string
						Affiliation          []struct{ Name string }
					}
				}
			}
		}
		if err := e.net.json(ctx, addr, &response); err != nil {
			return listing{}, 0, err
		}
		if response.Message.Items == nil {
			return listing{}, 0, errSource
		}
		list := listing{More: len(response.Message.Items) >= pageSize && (response.Message.Count == 0 || response.Message.Count > (index+1)*pageSize)}
		for _, work := range response.Message.Items {
			title := ""
			if len(work.Title) > 0 {
				title = truncate(work.Title[0], 260)
			}
			for i, a := range work.Author {
				if i >= 8 {
					break
				}
				code := identifier(a.ORCID)
				if a.Given == "" || a.Family == "" {
					continue
				}
				for _, ins := range a.Affiliation {
					if ins.Name == "" || len(ins.Name) > 200 || !matchesOrg(ins.Name, org) {
						continue
					}
					list.People = append(list.People, lead{Name: a.Given + " " + a.Family, Org: ins.Name, ORCID: code, Title: title, PaperURL: paperLink(work.DOI)})
					break
				}
			}
		}
		return list, listTTL(list), nil
	})
}

type link struct {
	URL string
	Lab bool
}

var labPath = regexp.MustCompile(`(?i)(^|[./_ -])([a-z0-9]*lab(s|oratory|oratories)?|research[-_ ]?group)([./_ -]|$)`)

func (e *engine) links(ctx context.Context, l lead) ([]link, error) {
	code := l.ORCID
	if code == "" {
		return nil, nil
	}
	return cached(ctx, &e.memo, "links:"+code, func() ([]link, time.Duration, error) {
		var response struct {
			Links struct {
				Items []struct {
					URL   struct{ Value string }
					Label string `json:"url-name"`
				} `json:"researcher-url"`
			} `json:"researcher-urls"`
		}
		if err := e.net.json(ctx, "https://"+orcid+"/v3.0/"+code+"/person", &response); err != nil {
			return nil, 0, err
		}
		var links []link
		for _, item := range response.Links.Items {
			u, err := universityURL(item.URL.Value)
			if err != nil {
				continue
			}
			links = append(links, link{u.String(), labPath.MatchString(u.Hostname() + u.Path + " " + item.Label)})
			if len(links) == 8 {
				break
			}
		}
		return links, freshness, nil
	})
}
func (e *engine) ifasRows(ctx context.Context, term string) ([]Contact, error) {
	params := url.Values{"pageID": {"0"}, "selectID": {"1"}, "m": {"0"}, "SearchEmp": {term}}
	if len(e.q.targets) == 0 {
		params.Set("expertise", "ON")
	}
	return e.page(ctx, lead{Org: "University of Florida", Kind: "ifas", Region: "Florida"}, "https://"+ifas+"/searchdir?"+params.Encode())
}
func (e *engine) page(ctx context.Context, l lead, addr string) ([]Contact, error) {
	if !e.q.sources[publications] {
		l.Title = ""
		l.PaperURL = ""
	}
	key := hash("records-v4", evidenceRevision, addr, l, e.q.roles, e.q.topics, e.q.targets, e.q.locations, e.q.keywords, e.q.All, e.q.Remote)
	return cached(ctx, &e.memo, key, func() ([]Contact, time.Duration, error) {
		body, final, err := e.net.get(ctx, addr, true)
		if err != nil {
			return nil, 0, err
		}
		u, err := universityURL(final)
		if err != nil {
			return nil, 0, err
		}
		if l.Kind == "ifas" && u.Host != ifas {
			return nil, 0, errSource
		}
		records, err := e.parser.parse(ctx, page{HTML: string(body), Host: u.Host, Name: l.Name, Org: l.Org, Kind: l.Kind, Roles: e.q.roles})
		if err != nil {
			return nil, 0, err
		}
		out := make([]Contact, 0, len(records.Rows))
		for _, r := range records.Rows {
			if c, ok := e.match(l, r, final); ok {
				out = append(out, c)
			}
		}
		if len(out) == 0 {
			return out, 15 * time.Minute, nil
		}
		rank(out)
		return out, freshness, nil
	})
}

// Keep fit and confidence independent. Within a page, a stronger attribution
// wins a tie, without turning the topic score into a probability.
func rank(rows []Contact) {
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		if a.Score != b.Score {
			return a.Score > b.Score
		}
		return a.Evidence.EmailConfirmed && a.Evidence.RoleConfirmed && !(b.Evidence.EmailConfirmed && b.Evidence.RoleConfirmed)
	})
}

var suffix = regexp.MustCompile(`\s+\([A-Z0-9-]{1,6}\)$`)

var subjectInitials = regexp.MustCompile(`\b(AI|ML|CS|NLP|HCI|EECS)\b`)

// Look for upper-case acronyms in the research interests of a single computing
// faculty card. Never use contact details, course lists or adjacent cards as
// evidence. Keep the source wording intact for the contact drawer and drafts.
func researchText(l lead, text string) string {
	if l.Kind == "campus" {
		switch l.Department {
		case "Computer science", "Artificial intelligence", "Electrical engineering and computer sciences":
			if matches := subjectInitials.FindAllString(text, -1); len(matches) > 0 {
				text += " " + academicTerms(strings.Join(matches, ","))
			}
		}
	}
	return clean(text)
}

func (e *engine) match(l lead, r record, addr string) (Contact, bool) {
	reject := Contact{}
	if len(r.Email) > 254 || r.Name == "" || r.Role == "" || len(r.Role) > 280 {
		return reject, false
	}
	q := e.q
	direct := l.Kind == "ifas" || l.Kind == "scholars" || l.Kind == "campus"
	if len(q.targets) > 0 && !anyTerm(clean(r.Name), q.targets) {
		return reject, false
	}
	// The page is the source of the contact. A paper may support the topic only
	// if Publications was selected and the identity came from that paper.
	topicText := r.Text
	source := "Faculty profile via ORCID"
	paperURL, paperTitle := "", ""
	if q.sources[publications] && l.Title != "" {
		title := clean(l.Title)
		if l.Kind == "paper" || anyTerm(title, q.topics) || anyTerm(title, q.keywords) {
			paperTitle = l.Title
			paperURL = l.PaperURL
			topicText += " " + paperTitle
		}
	}
	switch l.Kind {
	case "paper":
		source = "Publication and university profile"
	case "lab":
		source = "Lab website via ORCID"
	case "campus":
		source = l.Org + " · " + l.Department + " faculty"
		topicText += " " + l.Department
	case "scholars":
		source = "UF College of Medicine scholars directory"
	case "ifas":
		source = "UF/IFAS faculty directory"
	}
	text := researchText(l, topicText)
	var topics []string
	for _, t := range q.topics {
		if has(text, t) {
			topics = append(topics, t)
		}
	}
	if len(q.topics) > 0 && len(topics) == 0 {
		return reject, false
	}
	hits := 0
	for _, k := range q.keywords {
		if has(text, k) {
			hits++
		}
	}
	if len(q.keywords) > 0 && (hits == 0 || q.All && hits < len(q.keywords)) {
		return reject, false
	}
	region := ""
	place := clean(l.Org + " " + l.Region + " " + l.City)
	if !direct {
		place += " " + clean(r.Text)
	}
	if direct || l.Region == "US" {
		place += " usa united states united states of america us"
	}
	for _, loc := range q.locations {
		if has(place, suffix.ReplaceAllString(loc, "")) {
			region = loc
			break
		}
	}
	if len(q.locations) > 0 && region == "" {
		return reject, false
	}
	if direct {
		region = l.Region
	} else if region == "" {
		region = l.Region
	}
	if region == "" {
		region = "Not listed"
	}
	area := strings.Join(topics, ", ")
	if r.Specialty != "" {
		area = r.Specialty
	}
	if area == "" {
		area = r.Role
	}
	score := 75
	if q.Remote && !anyTerm(clean(r.Text), []string{"work remotely", "remote work", "remote position", "remote positions", "remote internships", "remote opportunities", "virtual internships"}) {
		score -= 5
	}
	if len(q.topics) > 0 {
		score += (15*len(topics) + len(q.topics)/2) / len(q.topics)
	} else {
		score += 15
	}
	if region != "Not listed" {
		score += 5
	}
	if direct {
		score += 5
	}
	excerpt := r.Specialty
	if excerpt == "" {
		// Show relevant page text, bounded to one supporting passage. Keep
		// publication topics out of source excerpts used for drafting.
		for _, sentence := range strings.FieldsFunc(r.Text, func(c rune) bool { return c == '.' || c == '!' || c == '?' || c == '\n' }) {
			if (len(sentence) >= 20 || l.Kind == "campus") && anyTerm(researchText(l, sentence), topics) && !strings.Contains(sentence, "@") {
				excerpt = strings.TrimSpace(sentence)
				break
			}
		}
	}
	why := fmt.Sprintf("%s lists %s at %s.", source, r.Name, l.Org)
	if l.Kind == "campus" {
		why = fmt.Sprintf("Listed as %s in %s.", r.Role, l.Department)
	}
	if len(topics) > 0 {
		why += " Matched " + strings.Join(topics, ", ") + "."
	}
	return Contact{Name: r.Name, Email: r.Email, Org: l.Org, Area: truncate(area, 160), Role: r.Role, Region: region, Source: source, Website: addr, Score: score, Rationale: truncate(why, 500), Evidence: Proof{EmailConfirmed: r.EmailConfirmed, RoleConfirmed: r.RoleConfirmed, Eligibility: "Not confirmed", Excerpt: truncate(excerpt, 300), CheckedAt: e.now().UTC().Format(time.RFC3339), PaperTitle: paperTitle, PaperURL: paperURL}}, true
}
