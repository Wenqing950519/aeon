from playwright.sync_api import sync_playwright
from pathlib import Path
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for width,height in [(1366,768),(390,844),(768,1024),(360,740),(1440,900)]:
  p=b.new_page(viewport={'width':width,'height':height}, reduced_motion='reduce')
  errors=[]
  p.on('pageerror',lambda e: errors.append(str(e)))
  p.set_default_timeout(2300)
  p.goto(Path('AEON-Islands.html').resolve().as_uri())
  assert p.locator('.bot').count()==12 and p.locator('.pin').count()==3
  assert p.evaluate('document.body.scrollWidth<=innerWidth')
  p.screenshot(path=f'web{width}.jpg',quality=89,full_page=True)
  p.locator('.pin').nth(1).click()
  p.locator('.action').click()
  p.locator('#home').click()
  p.locator('#all').click()
  p.locator('[data-agent="0"]').click()
  p.locator('#info [data-time="20"]').click()
  assert p.locator('#now').inner_text()=='00:20'
  p.locator('#play').click();p.wait_for_timeout(240)
  assert p.evaluate('t>20')
  p.locator('#history').click()
  assert p.locator('#info .entry').count()==6
  p.keyboard.press('Escape')
  assert not errors,errors
  p.close();print(width,'ok')
