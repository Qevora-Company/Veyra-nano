from playwright.sync_api import sync_playwright
from pathlib import Path
root=Path('docs/screens');root.mkdir(exist_ok=True,parents=True)
with sync_playwright() as p:
 b=p.chromium.launch(channel="chrome",headless=True)
 for w,h in [(1360,860),(390,844)]:
  t=b.new_page(viewport={'width':w,'height':h})
  errors=[];t.on("pageerror",lambda e:errors.append(str(e)))
  for path in ['home','tools','plugins','skills','projects','plans','models','docs','status','credits','chat','developers','developers/models','developers/playground','developers/agents','developers/credits','developers/keys','developers/usage','developers/plans','developers/docs','developers/status','developers/account','login','register']:
   r=t.goto('http://127.0.0.1:4173/'+path);t.wait_for_timeout(250);assert r.status==200
   print(w,path,r.status,t.evaluate('document.documentElement.scrollWidth-innerWidth'),t.locator('body').inner_text()[:28].replace('\n',' '))
   if path in ('login','register','models','home','tools','plugins','skills','projects','plans','chat','developers','developers/models','developers/keys','developers/usage','developers/playground'):
    t.wait_for_timeout(530);t.screenshot(path=str(root/f'{path.replace(chr(47), chr(45))}-{w}.png'))
   if path=='plugins':
    assert t.get_by_text('No plugins yet',exact=True).is_visible()
    assert t.locator('#plugin-list article').count()==0
   if path=='skills':
    assert t.get_by_text('No skills yet',exact=True).is_visible()
    t.get_by_role('button',name='Add skill',exact=True).click();t.locator('#add-plugin input').first.fill('Review code');t.locator('#add-plugin textarea').fill('Review code for clarity.');t.locator('#add-plugin').get_by_role('button',name='Add skill').click();assert t.get_by_text('@review-code · Skill',exact=True).is_visible();t.get_by_role('button',name='Use in chat').click();t.wait_for_url('**/chat**');t.wait_for_timeout(400);assert t.locator('#prompt').input_value()=='@review-code ';t.locator('#prompt').fill('@rev');assert t.locator('#mention-list').get_by_text('Review code · @review-code').is_visible();t.goto('http://127.0.0.1:4173/skills');t.once('dialog',lambda d:d.accept());t.get_by_role('button',name='Remove',exact=True).click();assert t.get_by_text('No skills yet',exact=True).is_visible()
   if path=='chat':
    t.keyboard.press('Control+j');assert t.locator('#commands').is_visible();t.keyboard.press('Escape')
    assert t.locator('#model option').evaluate_all('o=>o.map(x=>x.value)')==['veyra-kestrel','nova-loom']
    t.locator('#prompt').fill('small useful test');t.locator('#prompt').press('Enter');assert t.locator('#auth-dialog').is_visible();assert t.locator('#prompt').input_value()=='small useful test';t.keyboard.press('Escape')
    if w>850:
     t.locator('#plugins').click();t.wait_for_url('**/plugins');assert t.get_by_text('No plugins yet',exact=True).is_visible()
   if path in ('login','register'):
    assert t.locator('.auth-pane').is_visible()
    assert t.locator('.voice-scene select,.voice-scene button').count()==0
    if w<700:
     scene=t.locator('.voice-scene').bounding_box();form=t.locator('.auth-pane').bounding_box();assert scene['y']+scene['height']<=form['y']+1,(scene,form)
    box=t.locator('.welcome-sphere').bounding_box()
    assert .85 < box["height"]/box["width"] < 1.15
   if path=="developers/models":assert t.get_by_role("heading",name="Veyra Kestrel",exact=True).is_visible();assert t.locator("#models .model-card:visible").count()==2;assert t.get_by_text("Uncensored").count()==0;assert t.get_by_text("Nano").count()==0
   if path.startswith('developers'):assert t.locator('#console-content >section').count()==1
   if path=="tools":assert t.locator("article form").count()==7
  assert not errors,errors
  t.close()
 b.close()
