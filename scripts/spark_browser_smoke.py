"""Run a real Spark page in Chromium with Firebase SDK calls mocked."""
import os
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import re
from threading import Thread
from playwright.sync_api import sync_playwright, expect

modules = {
"firebase-app.js": "export const initializeApp = x => x;",
"firebase-auth.js": """
let watch; export const getAuth = () => ({});
export class GoogleAuthProvider {}
export const onAuthStateChanged = (_, fn) => {watch = fn; fn(null)};
export const signInWithPopup = async () => watch({uid:'me'});
export const signOut = async () => watch(null);
""",
"firebase-firestore.js": """
let listen, row = null; export const getFirestore = () => ({});
export const doc = firestore => ({firestore});
export const serverTimestamp = () => ({toMillis:()=>Date.now()});
const snap = () => ({exists:()=>!!row, data:()=>row, metadata:{fromCache:false}});
export const onSnapshot = (_, __, fn) => {listen=fn; fn(snap()); return () => {listen = null}};
export const runTransaction = async (_, action) => action({get:()=>snap(),set:(_, next)=>{row=next; listen(snap())}});
window.testComplete = () => {row.state='ready'; listen(snap());};
"""}
root = Path(__file__).resolve().parents[1] / "spark" / "public"
handler = partial(SimpleHTTPRequestHandler, directory=str(root))
with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    chromium = os.getenv("SPARK_CHROMIUM")
    b = p.chromium.launch(**({"executable_path": chromium,
                              "args": ["--no-zygote", "--single-process"]} if chromium else {}))
    page=b.new_page(viewport={'width':390,'height':844})
    page.route('**/__/firebase/init.json',lambda r:r.fulfill(json={'projectId':'demo-autopilot-spark'}))
    page.route('https://www.gstatic.com/firebasejs/13.4.0/*',lambda r:r.fulfill(
        body=modules[r.request.url.rsplit('/',1)[-1]],content_type='text/javascript',
        headers={'Access-Control-Allow-Origin':'*'}))
    page.goto(f'http://127.0.0.1:{server.server_port}')
    page.get_by_role('button',name='Sign in with Google').click()
    expect(page.get_by_role('heading',name='Nothing queued yet')).to_be_visible()
    page.get_by_label('Recording filename').fill('bad/path.mp4')
    page.get_by_role('checkbox').check()
    page.get_by_role('button',name='Queue private draft').click()
    expect(page.get_by_role('alert')).to_contain_text('Enter a filename')
    page.get_by_label('Recording filename').fill('play.mp4')
    page.get_by_role('button',name='Queue private draft').click()
    expect(page.get_by_role('heading',name='Waiting for Windows')).to_be_visible()
    expect(page.get_by_role('button',name='Queue private draft')).to_be_disabled()
    page.evaluate('window.testComplete()')
    expect(page.get_by_role('heading',name='Draft ready on Windows')).to_be_visible()
    expect(page.locator('#output')).to_have_text(re.compile(r'media/output/spark/[0-9a-f]{32}[.]mp4'))
    for width in (320,390,1280):
        page.set_viewport_size({'width':width,'height':844})
        assert page.evaluate('document.documentElement.scrollWidth === innerWidth')
    page.get_by_role('button',name='Sign out').click()
    expect(page.get_by_role('button',name='Sign in with Google')).to_be_visible()
    b.close()
    server.shutdown()
print('Chromium: signed-out, queue validation, queued, ready, responsive widths and sign-out; Firebase browser APIs mocked.')
