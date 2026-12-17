// The desktop sends one bounded request over stdin. Only public query terms are
// eligible for provider URLs. Seen hashes and local filters never leave this device.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"golang.org/x/text/unicode/norm"
	"regexp"
	"strings"
	"unicode"
)

const (
	faculty      = "Faculty directories"
	labs         = "Lab websites"
	publications = "Publications"
)

type Query struct {
	Topics      string   `json:"topics"`
	Keywords    string   `json:"keywords"`
	Institution string   `json:"institution"`
	Targets     string   `json:"targets"`
	Roles       string   `json:"roles"`
	Locations   string   `json:"locations"`
	Sources     string   `json:"sources"`
	All         bool     `json:"all"`
	Remote      bool     `json:"remote"`
	Limit       int      `json:"limit"`
	MinScore    int      `json:"minScore"`
	PerOrg      int      `json:"perOrg"`
	Exclude     string   `json:"exclude"`
	Seen        []string `json:"seen"`
	Refresh     bool     `json:"refresh"`
	Deeper      bool     `json:"deeper"`
}
type request struct {
	Version int    `json:"version"`
	Key     []byte `json:"key"`
	Query   Query  `json:"query"`
}
type search struct {
	Query
	topics, keywords, orgs, targets, roles, locations, excluded []string
	sources                                                     map[string]bool
	seen                                                        map[string]bool
}
type Contact struct {
	Name      string `json:"name"`
	Email     string `json:"email"`
	Org       string `json:"org"`
	Area      string `json:"area"`
	Role      string `json:"role"`
	Region    string `json:"region"`
	Source    string `json:"source"`
	Website   string `json:"website"`
	Score     int    `json:"score"`
	Rationale string `json:"rationale"`
	Evidence  Proof  `json:"evidence"`
}
type Proof struct {
	EmailConfirmed bool   `json:"emailConfirmed"`
	RoleConfirmed  bool   `json:"roleConfirmed"`
	Eligibility    string `json:"eligibility"`
	Excerpt        string `json:"excerpt"`
	CheckedAt      string `json:"checkedAt"`
	PaperTitle     string `json:"paperTitle,omitempty"`
	PaperURL       string `json:"paperUrl,omitempty"`
}
type Reference struct {
	Title  string `json:"title"`
	URL    string `json:"url"`
	Author string `json:"author"`
	Org    string `json:"org"`
}
type Progress struct {
	Department  string      `json:"department,omitempty"`
	Deeper      bool        `json:"deeper"`
	Exhausted   bool        `json:"exhausted"`
	Papers      []Reference `json:"papers,omitempty"`
	Stage       string      `json:"stage"`
	Found       int         `json:"found"`
	Skipped     int         `json:"skipped"`
	Checked     int         `json:"checked"`
	APIRequests int         `json:"apiRequests"`
	PageReads   int         `json:"pageReads"`
	CacheHits   int         `json:"cacheHits"`
	Unavailable []string    `json:"unavailable,omitempty"`
	More        bool        `json:"more"`
	Persistent  bool        `json:"persistent"`
}
type Event struct {
	Type     string    `json:"type"`
	Rows     []Contact `json:"rows,omitempty"`
	Progress Progress  `json:"progress"`
}

func digest(input string) string {
	v := sha256.Sum256([]byte(input))
	return hex.EncodeToString(v[:])
}
func hash(parts ...any) string {
	b, _ := json.Marshal(parts)
	return digest(string(b))
}
func clean(s string) string {
	var b strings.Builder
	space := true
	for _, r := range norm.NFKD.String(strings.ToLower(s)) {
		if unicode.Is(unicode.Mn, r) {
			continue
		}
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			b.WriteRune(r)
			space = false
		} else if !space {
			b.WriteByte(' ')
			space = true
		}
	}
	return strings.TrimSpace(b.String())
}
func has(text, term string) bool {
	term = clean(term)
	return term != "" && strings.Contains(" "+text+" ", " "+term+" ")
}
func anyTerm(text string, terms []string) bool {
	for _, t := range terms {
		if has(text, t) {
			return true
		}
	}
	return false
}
func split(s string) []string {
	var out []string
	keys := map[string]bool{}
	for _, v := range strings.Split(s, ",") {
		v = strings.Join(strings.Fields(v), " ")
		if k := clean(v); k != "" && !keys[k] {
			keys[k] = true
			out = append(out, v)
		}
	}
	return out
}

// Match abbreviations as entire academic terms only. Applying these to names,
// addresses or institutions can change the identity of a requested person.
func academicTerms(value string) string {
	terms := split(value)
	for i, term := range terms {
		switch clean(term) {
		case "cs", "comp sci", "compsci", "computer sciences":
			terms[i] = "Computer science"
		case "ml":
			terms[i] = "Machine learning"
		case "ai":
			terms[i] = "Artificial intelligence"
		case "nlp":
			terms[i] = "Natural language processing"
		case "hci":
			terms[i] = "Human computer interaction"
		case "eecs":
			terms[i] = "Electrical engineering and computer sciences"
		}
	}
	return strings.Join(split(strings.Join(terms, ",")), ", ")
}

var unsafeField = regexp.MustCompile(`(?i)@|://|www\.|[\x00-\x1f\x7f]`)
var digestForm = regexp.MustCompile("^[a-f0-9]{64}$")
var badQuery = errors.New("invalid search criteria")

func validate(raw Query) (*search, error) {
	if raw.Limit < 1 || raw.Limit > 100 || raw.MinScore < 0 || raw.MinScore > 100 || raw.PerOrg < 0 || raw.PerOrg > 100 || len(raw.Seen) > 20000 {
		return nil, badQuery
	}
	for _, v := range []string{raw.Topics, raw.Keywords, raw.Targets, raw.Institution, raw.Roles, raw.Locations, raw.Sources, raw.Exclude} {
		if len(v) > 2400 || unsafeField.MatchString(v) || len(split(v)) > 24 {
			return nil, badQuery
		}
	}
	raw.Topics, raw.Keywords = academicTerms(raw.Topics), academicTerms(raw.Keywords)
	s := &search{Query: raw, topics: split(raw.Topics), keywords: split(raw.Keywords), targets: split(raw.Targets), orgs: split(raw.Institution), roles: split(raw.Roles), locations: split(raw.Locations), excluded: split(raw.Exclude), sources: map[string]bool{}, seen: map[string]bool{}}
	if len(s.orgs) > 3 || len(s.topics)+len(s.targets) == 0 || len(s.roles) == 0 {
		return nil, badQuery
	}
	if len(s.orgs) == 0 {
		s.orgs = []string{""}
	}
	for _, src := range split(raw.Sources) {
		switch src {
		case faculty, labs, publications:
			s.sources[src] = true
		default:
			return nil, badQuery
		}
	}
	if len(s.sources) == 0 {
		return nil, badQuery
	}
	for i, v := range s.roles {
		s.roles[i] = strings.TrimSuffix(strings.TrimSuffix(v, "s"), "S")
	}
	for _, h := range raw.Seen {
		if !digestForm.MatchString(h) {
			return nil, badQuery
		}
		s.seen[h] = true
	}
	return s, nil
}
func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	r := []rune(s)
	if len(r) > n {
		return string(r[:n])
	}
	return s
}
