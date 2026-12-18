import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DIRECTORY_SEASON, eventSearchHref, readDirectorySearch, teamSearchHref } from '../src/lib/directoryLinks.ts';

test('event match team links open the exact team number in Team Search', () => {
  const href = teamSearchHref(13684);
  assert.equal(href, '?team_number=13684');
  assert.deepEqual(readDirectorySearch(href), {
    mode: 'teams', eventQuery: '', exactEventCode: false, teamQuery: '13684', season: DEFAULT_DIRECTORY_SEASON,
  });
});

test('team history event links open exact Event Search (including parent and division codes)', () => {
  for (const code of ['USMINWCMP', 'USMINWCMPMC', 'USMINWCMPWF']) {
    const href = eventSearchHref(code);
    assert.equal(href, `?event=${code}`);
    assert.deepEqual(readDirectorySearch(href), {
      mode: 'events', eventQuery: code, exactEventCode: true, teamQuery: '', season: DEFAULT_DIRECTORY_SEASON,
    });
  }
});

test('older exact-event links, event text searches and team-name links still work', () => {
  const exact = readDirectorySearch('?event_code=USMINWCMP&season=2026');
  assert.equal(exact.mode, 'events');
  assert.equal(exact.eventQuery, 'USMINWCMP');
  assert.equal(exact.exactEventCode, true);
  const search = readDirectorySearch('?event_search=Michigan%20Qualifier');
  assert.equal(search.mode, 'events');
  assert.equal(search.eventQuery, 'Michigan Qualifier');
  assert.equal(search.exactEventCode, false);
  assert.equal(readDirectorySearch('?team_name=Infinity%20Tech').teamQuery, 'Infinity Tech');
  assert.equal(readDirectorySearch('').mode, 'teams');
});

test('cross-links preserve non-default seasons and safely encode event codes', () => {
  assert.equal(teamSearchHref(13684, 2025), '?team_number=13684&season=2025');
  assert.equal(readDirectorySearch(teamSearchHref(13684, 2025)).season, 2025);
  assert.equal(eventSearchHref('USMI+EVENT', 2025), '?event=USMI%2BEVENT&season=2025');
  const result = readDirectorySearch(eventSearchHref('USMI+EVENT', 2025));
  assert.equal(result.eventQuery, 'USMI+EVENT');
  assert.equal(result.season, 2025);
  assert.equal(readDirectorySearch('?event=USMI&season=invalid').season, DEFAULT_DIRECTORY_SEASON);
  assert.equal(readDirectorySearch('?event=USMI&season=2026.5').season, DEFAULT_DIRECTORY_SEASON);
});
