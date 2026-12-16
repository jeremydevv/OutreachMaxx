package main

import (
	"context"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

var institutionID = regexp.MustCompile(`^https://openalex\.org/(I[0-9]+)$`)

// Institution names are not publication keywords. Only use an unambiguous
// search result or an exact acronym, and still filter every individual author.
func (e *engine) school(ctx context.Context, org string) (string, error) {
	if org == "" {
		return "", nil
	}
	if isUF(org) {
		org = "University of Florida"
	}
	key := hash("school-v1", clean(org))
	return cached(ctx, &e.memo, key, func() (string, time.Duration, error) {
		values := url.Values{"search": {org}, "select": {"id,display_name,country_code,display_name_acronyms"}, "per_page": {"8"}}
		var out struct {
			Results []struct {
				institution
				Acronyms []string `json:"display_name_acronyms"`
			}
		}
		if err := e.net.json(ctx, "https://"+alex+"/institutions?"+values.Encode(), &out); err != nil {
			return "", 0, err
		}
		matches := map[string]bool{}
		for _, s := range out.Results {
			id := institutionID.FindStringSubmatch(s.ID)
			if id == nil {
				continue
			}
			for _, v := range append(s.Acronyms, s.Name) {
				if clean(v) == clean(org) {
					matches[id[1]] = true
				}
			}
		}
		if len(matches) == 1 {
			for id := range matches {
				return id, freshness, nil
			}
		}
		return "", 15 * time.Minute, nil
	})
}
func usOnly(q *search) bool {
	if len(q.locations) != 1 {
		return false
	}
	switch clean(suffix.ReplaceAllString(q.locations[0], "")) {
	case "us", "usa", "united states", "united states of america":
		return true
	default:
		return false
	}
}

// A work page holds at most 12 x 8 people. The API accepts up to 100 IDs.
// Link an ORCID using the exact OpenAlex ID, never response order or name.
func (e *engine) completeIDs(ctx context.Context, people []lead) error {
	ids := map[string]bool{}
	for _, person := range people {
		if person.ORCID == "" {
			if m := authorID.FindStringSubmatch(person.ID); m != nil {
				ids[m[1]] = true
			}
		}
	}
	if len(ids) == 0 {
		return nil
	}
	if len(ids) > 100 {
		return errBudget
	}
	keys := make([]string, 0, len(ids))
	for id := range ids {
		keys = append(keys, id)
	}
	sort.Strings(keys)
	key := hash("authors-by-id-v1", keys)
	results, err := cached(ctx, &e.memo, key, func() (map[string]string, time.Duration, error) {
		values := url.Values{"filter": {"id:" + strings.Join(keys, "|")}, "select": {"id,orcid"}, "per_page": {"100"}}
		var response struct{ Results []author }
		if err := e.net.json(ctx, "https://"+alex+"/authors?"+values.Encode(), &response); err != nil {
			return nil, 0, err
		}
		if response.Results == nil {
			return nil, 0, errSource
		}
		links := map[string]string{}
		for _, r := range response.Results {
			if m := authorID.FindStringSubmatch(r.ID); m != nil && ids[m[1]] {
				links[r.ID] = identifier(r.ORCID)
			}
		}
		if len(links) == 0 {
			return links, 15 * time.Minute, nil
		}
		return links, freshness, nil
	})
	if err != nil {
		return err
	}
	for i, p := range people {
		if p.ORCID == "" {
			people[i].ORCID = results[p.ID]
		}
	}
	return nil
}
