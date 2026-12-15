import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProject} from '../src/model.ts';
import {parseProject} from '../src/project-format.js';
import {guardedProjectPreparation} from '../src/guarded-project-preparation.ts';
test('guarded project preparation captures unsaved edits independently of later changes',()=>{
 const p=makeProject('Saved title',1920,1080,24);
 p.title='Unsaved title';
 const captured=guardedProjectPreparation(p,'mp4');
 p.title='Later title';
 assert.equal(parseProject(captured.text).title,'Unsaved title');
 assert.equal(captured.request.outputName,'Unsaved title.mp4');
 assert.equal(captured.request.projectId,p.id);
 assert.ok(Object.isFrozen(captured.request));
});
test('guarded project preparation uses existing extended geometry and safe MOV name',()=>{
 const p=makeProject('Storyboard',1920,1080,24);
 p.title='---';
 const captured=guardedProjectPreparation(p,'mov');
 assert.equal(captured.request.outputName,'Storyboard.mov');
 assert.equal(captured.request.width,1920);
 assert.equal(captured.request.height,1080);
 assert.equal(captured.request.fps,24);
});
