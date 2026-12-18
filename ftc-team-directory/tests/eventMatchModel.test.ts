import test from 'node:test';
import assert from 'node:assert/strict';
import { eventMatchLabel, groupEventMatches, matchVideos, type EventMatch } from '../src/components/events/eventMatchModel.ts';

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
