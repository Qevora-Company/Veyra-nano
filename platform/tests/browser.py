from playwright.sync_api import sync_playwright
from pathlib import Path
root=Path('docs/screens');root.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
 b=p.chromium.launch(channel="chrome",headless=True)
 for w,h in [(1360,860),(390,844)]:
  t=b.new_page(viewport={'width':w,'height':h})
  errors=[];t.on("pageerror",lambda e:errors.append(str(e)))
  for path in ['home','tools','plugins','models','docs','status','credits','chat','developers','login','register']:
   r=t.goto('http://127.0.0.1:4173/'+path);t.wait_for_timeout(250);assert r.status==200
   print(w,path,r.status,t.evaluate('document.documentElement.scrollWidth-innerWidth'),t.locator('body').inner_text()[:28].replace('\n',' '))
   if path in ('login','models','home','tools','plugins','chat','developers'):
    t.wait_for_timeout(530);t.screenshot(path=str(root/f'{path}-{w}.png'))
   if path=='plugins':
    assert t.get_by_text('No plugins yet',exact=True).is_visible()
    assert t.locator('#cards article').count()==0
   if path=='chat':
    t.keyboard.press('Control+j');assert t.locator('#commands').is_visible();t.keyboard.press('Escape')
    t.locator('#prompt').fill('count words: small useful test');t.locator('#prompt').press('Enter');t.locator('.message.user .tiny').click(timeout=2000);assert 'small useful' in t.locator('#prompt').input_value()
    if w>700:
     t.locator('#plugins').click();t.wait_for_url('**/plugins');assert t.get_by_text('No plugins yet',exact=True).is_visible()
   if path in ('login','register'):
    assert t.locator('#access-field').is_visible()
    box=t.locator('.welcome-sphere').bounding_box()
    assert .85 < box["height"]/box["width"] < 1.15
   if path=="developers":assert t.get_by_text("Kestrel Uncensored",exact=True).is_visible()
   if path=="tools":assert t.locator("article form").count()==7
  assert not errors,errors
  t.close()
 b.close()
