'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {commands,normalizeState,commandEnabled} = require('../desktop/native-menu-contract.cjs');
test('command identifiers are unique and unknown commands are rejected',()=>{
 assert.equal(new Set(commands).size,commands.length);
 for(const id of ['unknown','constructor','__proto__',null]) assert.equal(commandEnabled(id,{project:true}),false);
});
test('no project permits only appropriate global commands',()=>{
 for(const id of commands) assert.equal(commandEnabled(id,{}),['new','open','preferences','help','keyboard-shortcuts'].includes(id),id);
 assert.equal(commandEnabled('clear-recent',{hasRecent:true}),true);
});
test('busy and modal states block all contract commands',()=>{
 for(const key of ['busy','modal']) for(const id of commands)
 assert.equal(commandEnabled(id,{project:true,hasRecent:true,canUndo:true,canRedo:true,[key]:true}),false,id);
});
test('history and transport reflect context',()=>{
 assert.equal(commandEnabled('undo',{project:true}),false);
 assert.equal(commandEnabled('undo',{project:true,canUndo:true}),true);
 assert.equal(commandEnabled('redo',{project:true,canRedo:true}),true);
 assert.equal(commandEnabled('play',{project:true}),true);
 assert.equal(commandEnabled('pause',{project:true}),false);
 assert.equal(commandEnabled('pause',{project:true,playing:true}),true);
 assert.equal(commandEnabled('stop',{project:true,playing:true}),true);
 assert.equal(commandEnabled('export-animatic',{project:true,playing:true}),false);
});
test('state accepts only explicit own boolean flags',()=>{
 const state=normalizeState(Object.assign(Object.create({project:true}),{busy:'true',modal:1,playing:true}));
 assert.equal(state.project,false);
 assert.equal(state.busy,false);
 assert.equal(state.modal,false);
 assert.equal(state.playing,true);
 assert.equal(Object.isFrozen(state),true);
});
