const { test }=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
test('cloud index identifies the isolated mode and uses a root base URL',()=>{
 const html=fs.readFileSync('dist/cloud-preview/index.html','utf8')
 assert.match(html,/<meta name="autopilot-mode" content="cloud-demo">/)
 assert.match(html,/<base href="\/"/)
 assert.doesNotMatch(html,/127\.0\.0\.1|\/angular\//)
})
