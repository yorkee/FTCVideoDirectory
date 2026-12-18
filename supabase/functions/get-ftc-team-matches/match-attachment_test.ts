import test from "node:test";
import assert from "node:assert/strict";
import { matchesPublishedIdentity, type OfficialMatch, type PublishedMatch } from "./match-attachment.ts";

const teams = [
  { teamNumber: 24253, station: "Red1" }, { teamNumber: 13684, station: "Red2" },
  { teamNumber: 10016, station: "Blue1" }, { teamNumber: 10644, station: "Blue2" },
];
const final = (n: number): OfficialMatch => ({
  matchNumber: n, firstSeries: 1, description: `Finals ${n}`, tournamentLevel: "playoff",
  redTeams: teams.slice(0,2), blueTeams: teams.slice(2),
});
const published = (n: number): PublishedMatch => ({
  match_number: n, first_series: 1, match_phase: "playoff",
  ftc_match_teams: teams.map(t => ({team_number: t.teamNumber, alliance: null, station: null})),
});
test("three games in one series attach to their own official Finals labels with no stations", () => {
  const rows = [1,2,3].map(published);
  for (const n of [1,2,3]) {
    const matches = rows.filter(row => matchesPublishedIdentity(row, final(n)));
    assert.equal(matches.length, 1);
    assert.equal(matches[0].match_number, n);
    assert.equal(final(n).description, `Finals ${n}`);
  }
});
test("alternate official numbering keeps the raw series identity", () => {
  assert.equal(matchesPublishedIdentity({...published(1), first_series: 2},
    {...final(2), matchNumber: 1, firstSeries: 2}), true);
});
test("rejects wrong series, missing or different team, mismatched/partial stations", () => {
  const row = published(2);
  assert.equal(matchesPublishedIdentity({...row, first_series: 2},final(2)), false);
  assert.equal(matchesPublishedIdentity({...row,ftc_match_teams: row.ftc_match_teams.slice(0,3)},final(2)),false);
  assert.equal(matchesPublishedIdentity({...row,ftc_match_teams: [
    {...row.ftc_match_teams[0],team_number: 99},...row.ftc_match_teams.slice(1)]},final(2)),false);
  assert.equal(matchesPublishedIdentity({...row,ftc_match_teams: [
    {...row.ftc_match_teams[0],alliance:"blue",station:1},...row.ftc_match_teams.slice(1)]},final(2)),false);
});
test("station-assigned exact match remains supported", () => {
  const row = published(3);
  row.ftc_match_teams = teams.map(t => ({ team_number:t.teamNumber,
    alliance:t.station.slice(0,-1).toLowerCase(),station:Number(t.station.slice(-1))}));
  assert.equal(matchesPublishedIdentity(row,final(3)),true);
});
test("ordinary playoffs and qualifications keep existing fallback rules", () => {
  const ordinary = {...final(2),description:"Playoff Match 2",matchNumber:1,firstSeries:2};
  assert.equal(matchesPublishedIdentity({...published(2),first_series:0},ordinary),true);
  assert.equal(matchesPublishedIdentity(published(1),ordinary),false);
  const qual = {...final(2),description:"Qualification 2",tournamentLevel:"qual",firstSeries:0};
  assert.equal(matchesPublishedIdentity({...published(2),match_phase:"qualification",first_series:0},qual),true);
  assert.equal(matchesPublishedIdentity(published(2),qual),false);
});
test("finals are not attached using a legacy playoff display number alone", () => {
  assert.equal(matchesPublishedIdentity({...published(2),first_series:0},
    {...final(2),description:"Finals Match 2"}),false);
});
test("legacy bracket identity may attach an exact station-assigned roster", () => {
  const row = {...published(9),first_series:0,
    ftc_match_teams:teams.map(t=>({team_number:t.teamNumber,alliance:t.station.slice(0,-1).toLowerCase(),station:Number(t.station.slice(-1))}))};
  const ordinary={...final(1),matchNumber:1,firstSeries:9,description:"Lower Bracket Round 5 Match M 9"};
  assert.equal(matchesPublishedIdentity(row, ordinary),true);
  assert.equal(matchesPublishedIdentity({...row,ftc_match_teams:[]},{...ordinary,redTeams:[],blueTeams:[]}),false);
});
