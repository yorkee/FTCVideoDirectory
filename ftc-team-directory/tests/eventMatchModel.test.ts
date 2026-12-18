import test from 'node:test';
import assert from 'node:assert/strict';
import { eventMatchLabel, eventTeamNumberBatches, groupEventMatches, loadEventTeamNames, matchTeamLabels, matchVideos, type EventMatch } from '../src/components/events/eventMatchModel.ts';

const match: EventMatch = {
  matchNumber: 1, firstSeries: 0, description: 'Qualification 1', tournamentLevel: 'qual',
  startTime: null, scoreRedFinal: 0, scoreBlueFinal: 0, redTeams: [], blueTeams: [],
};
const video = {youtubeVideoId:'abcdefghijk',startSeconds:123,youtubeUrl:'https://www.youtube.com/watch?v=abcdefghijk'};
test('all matches is the default complete group and video filters include only real links', () => {
  const rows = [match, {...match,matchNumber:2,videos:[video]},
    {...match, tournamentLevel:'playoff',description:'Finals 1',videos:[video]}];
  assert.equal(groupEventMatches(rows,'all').qualifications.length,2);
  assert.equal(groupEventMatches(rows,'all').playoffs.length,1);
  assert.equal(groupEventMatches(rows,'with-video').qualifications.length,1);
  assert.equal(groupEventMatches(rows,'without-video').qualifications.length,1);
  assert.equal(groupEventMatches(rows,'without-video').playoffs.length,0);
});
test('match links are timestamped, safe, and unique; official final description stays intact', () => {
  const rows = [video, video, {...video, startSeconds:-1},{...video, youtubeVideoId:'bad'}];
  assert.deepEqual(matchVideos({...match,videos:rows}).map(v=>v.youtubeUrl),
    ['https://www.youtube.com/watch?v=abcdefghijk&t=123s']);
  assert.equal(eventMatchLabel({...match,tournamentLevel:'playoff',description:'Finals 2'}),'Finals 2');
});

test('team name lookup includes both alliances and pending teams, once per exact number', () => {
  const rows = [
    {...match, redTeams: [{teamNumber: 13684}, {team: '10016'}], blueTeams: [{teamNumber: 10644}, {teamNumber: 24253}]},
    {...match, redTeams: [{teamNumber: 13684}], unknownTeams: [{team: 10016}, {teamNumber: 11846}, {teamNumber: 0}, {teamNumber: 'bad'}]},
  ];
  assert.deepEqual(eventTeamNumberBatches(rows), [[13684, 10016, 10644, 24253, 11846]]);
  assert.deepEqual(eventTeamNumberBatches([]), []);
  const largeEvent = {...match, redTeams: Array.from({length: 205}, (_, i) => ({teamNumber: i + 1}))};
  assert.deepEqual(eventTeamNumberBatches([largeEvent]).map(batch => batch.length), [100, 100, 5]);
});

test('labels preserve alliance order, show exact team numbers, and do not guess missing names', () => {
  const names = new Map([[13684, ' Infinity Tech '], [11846, 'Other team'], [10016, ' ']]);
  assert.deepEqual(matchTeamLabels([{team: 10016}, {teamNumber: 13684}, {teamNumber: 1184}], names), [
    {number: 10016, name: ''}, {number: 13684, name: 'Infinity Tech'}, {number: 1184, name: ''},
  ]);
});

test('a failed name batch does not suppress names from other batches or match data', async () => {
  const event = {...match, redTeams: Array.from({length: 101}, (_, i) => ({teamNumber: i + 1})), videos: [video]};
  const result = await loadEventTeamNames([event], async numbers => {
    if (numbers.includes(101)) throw new Error('lookup unavailable');
    return [{team_number: 1, team_name: ' First team '}, {team_number: 2, team_name: null}];
  });
  assert.equal(result.unavailable, true);
  assert.deepEqual([...result.names], [[1, 'First team']]);
  assert.equal(matchVideos(event).length, 1);
  assert.equal(matchTeamLabels(event.redTeams, result.names).length, 101);
  const empty = await loadEventTeamNames([], async () => {throw new Error('unexpected request');});
  assert.deepEqual(empty, {names: new Map(), unavailable: false});
});
