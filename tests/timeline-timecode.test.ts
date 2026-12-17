import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTimelineTimecode } from '../src/timeline-timecode.ts';

for (const fps of [12,24,25,30,48,50,60]) {
  test('timeline timecode at '+fps+' fps',()=>{
    assert.equal(parseTimelineTimecode('00:00:00',fps),0);
    assert.equal(parseTimelineTimecode('01:02:03',fps),62*fps+3);
    assert.equal(parseTimelineTimecode('120:00:00',fps),7200*fps);
    assert.equal(parseTimelineTimecode('00:00:'+String(fps-1).padStart(2,'0'),fps),fps-1);
    assert.equal(parseTimelineTimecode('00:00:'+String(fps).padStart(2,'0'),fps),null);
  });
}
test('reject malformed or unsafe timecode',()=>{
  for(const value of ['', 'abc','-1:00:00','00:60:00','00:00:-1','00:00:1','00:00:00:00','99999999999999999999:00:00']) {
    assert.equal(parseTimelineTimecode(value,24),null,value);
  }
  assert.equal(parseTimelineTimecode('00:00:00',0),null);
  assert.equal(parseTimelineTimecode('00:00:00',23.976),null);
});
