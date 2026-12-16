const assert=require('node:assert/strict');
const {filterUploads,formatDuration,videoThumbnail,videoHref,defaultFilters}=require('../src/app/youtube-library-state.ts');
const rows=[
 {id:'Abcdefghij1',title:'Rally night',published_at:'2026-12-16T08:00:00Z',privacy:'public',views:'0'},
 {id:'Abcdefghij2',title:'Builder',published_at:'2026-09-01T08:00:00Z',privacy:'unlisted',views:'100'},
 {id:'Abcdefghij3',title:'rally finale',published_at:'2026-12-13T08:00:00Z',privacy:null,views:null},
];
const anchor='2026-12-17T00:00:00Z';
assert.deepEqual(filterUploads(rows,{...defaultFilters,query:' RALLY ',date:'30'},anchor).map(v=>v.id),['Abcdefghij1','Abcdefghij3']);
assert.deepEqual(filterUploads(rows,{...defaultFilters,sort:'views'},anchor).map(v=>v.views),['100','0',null]);
assert.deepEqual(filterUploads(rows,{...defaultFilters,visibility:'unlisted'},anchor).map(v=>v.title),['Builder']);
assert.equal(filterUploads(rows,{...defaultFilters,date:'7'},'wrong').length,0);
assert.deepEqual(filterUploads(rows,{...defaultFilters,sort:'oldest'},anchor).map(v=>v.title),['Builder','rally finale','Rally night']);
assert.equal(formatDuration('PT43S'),'0:43');
assert.equal(formatDuration('PT1H2M3S'),'1:02:03');
assert.equal(formatDuration('P1DT5S'),'24:00:05');
assert.equal(formatDuration('PT0S'),'0:00');
assert.equal(formatDuration('garbage'),null);
assert.equal(videoThumbnail('https://i.ytimg.com/vi/Abcdefghij1/hqdefault.jpg','Abcdefghij1'),'https://i.ytimg.com/vi/Abcdefghij1/hqdefault.jpg');
for(const url of [
 'https://i.ytimg.com/vi/Abcdefghij2/hqdefault.jpg','http://i.ytimg.com/vi/Abcdefghij1/hqdefault.jpg',
 'https://example.com/vi/Abcdefghij1/hqdefault.jpg','https://user@i.ytimg.com/vi/Abcdefghij1/hqdefault.jpg',
 'https://i.ytimg.com/vi/Abcdefghij1/hqdefault.jpg#test',
])assert.equal(videoThumbnail(url,'Abcdefghij1'),null);
assert.equal(videoHref('Abcdefghij1'),'https://www.youtube.com/watch?v=Abcdefghij1');
assert.equal(videoHref('Abcdefghij1?x'),null);
console.log('PASS: YouTube filter/sort, real zero, timestamp range, ISO duration and same-video CDN URLs.');
