// Measure differences in matching local captures without touching the site.
import assert from "node:assert/strict";
import {resolve,dirname,sep} from "node:path";
import {chromium} from "playwright-core";

const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1000},serviceWorkers:"block"});
  const folder=dirname(resolve(process.argv[2]));
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    const file=resolve(folder,"."+decodeURIComponent(url.pathname));
    if(url.origin!=="https://review.invalid"||!file.startsWith(folder+sep)||!/[.](png|html)$/.test(file))
      return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto("https://review.invalid/Review.html");
  assert.equal(await page.locator("img").evaluateAll(images=>images.every(i=>i.complete&&i.naturalWidth>0)),true);
  const report=[];
  for(const screen of ["stock","dashboard"]){
    await page.locator("label[for=inventory]").click();
    assert.equal(await page.locator("#inventory").isChecked(),screen==="stock");
    for(const edition of ["site","cloud","local"]){
      await page.locator("label[for="+edition+"]").click();
      const visible=page.locator(".screen:visible img:visible");
      assert.equal(await visible.count(),1);
      assert.ok(await page.locator("."+edition+" ."+screen+" img").isVisible());
      if(edition==="site")continue;
      const diff=await page.evaluate(({edition,screen})=>{
        const samples=["site",edition].map(view=>{
          const img=document.querySelector("."+view+" ."+screen+" img");
          const canvas=document.createElement("canvas");
          if(img.naturalWidth!==1280||img.naturalHeight!==850)throw Error("Unexpected fixture size");
          canvas.width=1280;canvas.height=850;
          const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);
          return ctx.getImageData(0,0,1280,850).data;
        });
        let count=0, high=0, max=0;
        for(let i=0;i<samples[0].length;i+=4){
          const delta=Math.max(...[0,1,2].map(k=>Math.abs(samples[0][i+k]-samples[1][i+k])));
          if(delta>0)count++;
          if(delta>24)high++;
          max=Math.max(delta,max);
        }
        return {differentPixels:count,channelDeltaAbove24:high,maxChannelDelta:max};
      },{edition,screen});
      await page.locator("label[for=paired]").click();
      assert.equal(await visible.count(),2);
      await page.locator("label[for=paired]").click();
      report.push({screen:screen==="stock"?"inventory":"overview",edition,...diff});
    }
  }
  console.log(JSON.stringify({width:1280,height:850,pixelsPerFrame:1280*850,report},null,2));
}finally{await browser.close()}
