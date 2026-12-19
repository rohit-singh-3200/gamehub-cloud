const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');

// Exercise the actual renderer with an in-memory DOM. No Tauri calls or disk scans.
function section(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, 'Update renderer boundaries after refactoring');
  return source.slice(a, b);
}
const renderer = section('function node(', 'function plainSteam(')
  + section('function provider(', 'byId("filter").onchange');
function element() {
  return {
    children: [], previousElementSibling: {}, classList: {toggle() {}},
    append(child) { this.children.push(child); },
    replaceChildren(...items) { this.children = items; },
    setAttribute(k, v) { this[k] = v; }
  };
}
const sample = [
  {id:1, name:'Racer 10', provider:'GOG'},
  {id:2, name:'Racer 3', steam:true, favourite:true},
  {id:3, name:'Racer 2', provider:'GOG'}
];
function render(filter='all', query='', sort='default', games=sample) {
  const ids = Object.fromEntries(['game-list','favourites-list','game-count','filter']
    .map(key => [key,element()]));
  vm.runInNewContext(renderer + '\nrenderGames()', {
    games, libraryFilter:filter, sortOrder:sort, search:{value:query},
    document:{createElement:element}, byId:id=>ids[id], selectedGame:null
  });
  const names = id => ids[id].children.map(el => el.children[0]?.textContent ?? el.textContent);
  return {main:names('game-list'), pins:names('favourites-list'), count:ids['game-count'].textContent};
}
test('pinned games appear exactly once and count includes all games', () => {
  assert.deepEqual(render(), {pins:['Racer 3'],main:['Racer 10','Racer 2'],count:'3 games'});
});
test('search ignores case and surrounding whitespace within the selected store', () => {
  assert.deepEqual(render('GOG','  rACER 1 ').main,['Racer 10']);
  assert.deepEqual(render('GOG','Racer 3').main,['No matching games']);
});
test('favourites-only view moves pins into the main list', () => {
  assert.deepEqual(render('favourites'), {main:['Racer 3'],pins:[],count:'3 games'});
});
test('numeric sorting leaves original order intact', () => {
  assert.deepEqual(render('all','','asc').main,['Racer 2','Racer 10']);
  assert.deepEqual(render('all','','desc').main,['Racer 10','Racer 2']);
  assert.deepEqual(sample.map(g=>g.id),[1,2,3]);
});
test('empty library, empty favourites and missing store have distinct messages', () => {
  assert.deepEqual(render('all','','default',[]).main,['No games added']);
  assert.deepEqual(render('favourites','','default',[sample[0]]).main,['No favourites yet']);
  assert.deepEqual(render('Epic').main,['No games from this source']);
});
test('single title containing markup remains literal text', () => {
  const title = '<b>Racer</b>';
  assert.deepEqual(render('all','','default',[{name:title,id:9}]),{main:[title],pins:[],count:'1 game'});
});
