import test from "node:test";
import assert from "node:assert/strict";
import { buildEventMatches, mergeScheduleAndResults } from "./event-match-data.ts";

const stations = ["Red1", "Red2", "Blue1", "Blue2"];
const teams = (numbers: number[]) => numbers.map((teamNumber, i) => ({teamNumber, station: stations[i]}));
const qualification = (n: number, numbers: number[]) => ({
  tournamentLevel: "qual", matchNumber: n, description: `Qualification ${n}`, teams: teams(numbers),
  scoreRedFinal: 100, scoreBlueFinal: 200,
});
const playoff = (n: number, numbers: number[]) => ({
  tournamentLevel: "playoff", matchNumber: 1, series: n, description: `Upper Bracket Round 1 Match M ${n}`, teams: teams(numbers),
  scoreRedFinal: 100, scoreBlueFinal: 200,
});
function published(n: number, numbers: number[], phase = "qualification", series = 0, count = 1) {
  return {
    match_phase: phase, match_number: n, first_series: series,
    ftc_match_teams: numbers.map(team_number => ({team_number, station: null, alliance: null})),
    ftc_match_videos: Array.from({length: count}, (_, i) => ({
      youtube_video_id: "abcdefghijk", start_seconds: n*100+i*30, youtube_url: `https://www.youtube.com/watch?v=abcdefghijk&t=${n*100+i*30}s`,
    })),
  };
}

test("event mode includes every match, even scheduled ones with no video or team filter", () => {
  const official = [qualification(1,[1,2,3,4]), qualification(2,[5,6,7,8]), qualification(3,[1,5,9,10])];
  const rows = [published(1,[1,2,3,4]),published(3,[1,5,9,10], "qualification", 0, 2)];
  const full = buildEventMatches(official, rows, null);
  assert.equal(full.length, 3);
  assert.deepEqual(full.map(m => m.videos.length), [1,0,2]);
  assert.deepEqual(buildEventMatches(official,rows,1).map(m=>m.matchNumber),[1,3]);
});

test("schedule and result merge by unique official match even when lineup changed", () => {
  const result = qualification(1,[1,2,3,4]);
  const schedule = {...qualification(1,[1,2,3,9]), scoreRedFinal:null, scoreBlueFinal:null};
  const upcoming = { ...qualification(2,[5,6,7,8]), scoreRedFinal:null,scoreBlueFinal:null };
  const merged = mergeScheduleAndResults({schedule:[schedule,upcoming]}, {matches:[result]}, "qual");
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].teams, result.teams);
  assert.equal(merged[0].scoreRedFinal, 100);
  assert.equal(merged[1].scoreRedFinal, null);
});

test("Michigan bracket labels Match M retain separate games with the same teams", () => {
  const roster = [20245,10538,10180,11228];
  const official = [playoff(4,roster),playoff(9,roster)];
  const recordings = [published(4,roster,"playoff"),published(9,roster,"playoff")];
  const matches = buildEventMatches(official, recordings, null);
  assert.equal(matches.length,2);
  assert.deepEqual(matches.map(m=>m.videos[0].startSeconds),[400,900]);
});

test("raw series playoff identity without stations can attach; separate finals retain all recordings", () => {
  const numbers = [5957,10255,10653,15104];
  const ordinary = buildEventMatches([playoff(9,numbers)],[published(1,numbers,"playoff",9)],null);
  assert.equal(ordinary[0].videos.length, 1);
  const official = [1,2,3].map(n=>({...playoff(1,numbers), matchNumber:n, description:`Finals ${n}`}));
  const rows = [published(1,numbers,"playoff",1,2),published(2,numbers,"playoff",1,2),published(3,numbers,"playoff",1)];
  const matches = buildEventMatches(official,rows,null);
  assert.deepEqual(matches.map(m=>m.description),["Finals 1","Finals 2","Finals 3"]);
  assert.deepEqual(matches.map(m=>m.videos.map(v=>v.startSeconds)),[[100,130],[200,230],[300]]);
  assert.equal(matches.some(m=>m.awaitingFirst),false);
});

test("wrong roster keeps official row unlinked and published recording separately identifiable", () => {
  const matches = buildEventMatches([qualification(1,[1,2,3,4])],[published(1,[1,2,3,8])],null);
  assert.equal(matches.length,2);
  assert.deepEqual(matches.map(m=>m.videos.length),[0,1]);
  assert.deepEqual(matches.map(m=>m.awaitingFirst),[false,true]);
});

test("ambiguous attachment does not show the same video on multiple official matches", () => {
  const roster = [1,2,3,4];
  const matches = buildEventMatches([playoff(1,roster), {...playoff(1,roster), matchNumber:2}],
    [published(1,roster,"playoff")],null);
  assert.equal(matches.filter(m=>!m.awaitingFirst).every(m=>!m.videos.length),true);
  assert.equal(matches.filter(m=>m.awaitingFirst).length,1);
});

test("different series with matching lineups don't merge", () => {
  const scheduled = [playoff(4,[1,2,3,4]), playoff(9,[1,2,3,4])];
  const merged = mergeScheduleAndResults({schedule:scheduled},{matches:[scheduled[1]]},"playoff");
  assert.deepEqual(merged.map(m=>m.series),[4,9]);
});
