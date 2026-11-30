import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { makeDevice } from '../src/catalog';
import { encodeProject } from '../src/data/archive';
import { createProject } from '../src/data/project';

test('prints the cabinet photo, all recorded breaker assignments and one vector schematic', async ({page},info) => {
  const doc=createProject('Cabinet export');
  const board=doc.data.boards[0];
  doc.data.circuitBoardMigration=true;
  const breaker=makeDevice('breaker',[]);
  breaker.code='QF10'; breaker.electrical={role:'mcb',poles:['L'],curve:'B',currentA:16};
  breaker.product={manufacturer:'Schneider Electric',range:'Easy9',reference:'EZ9F27116',mounting:'din',
    sourceUrl:'https://www.se.com/',sourceDocument:'Easy9',sourcePage:1,verifiedAt:'2026-01-01'};
  const other=makeDevice('breaker',[breaker]); other.code='QF2';
  doc.data.devices=[breaker,other];
  board.rows[0].placements=[{deviceId:breaker.id,start:2},{deviceId:other.id,start:5}];
  const endpoint={kind:'device' as const, deviceId:breaker.id, pole:0, side:'bottom' as const};
  doc.data.circuits=['East lights','West lights'].map((name,i)=>({
    id:`c${i}`,code:`C${i+3}`,name,color:'#00917a',notes:'',protectionDeviceId:other.id,
    boardConnections:[{boardId:board.id,hidden:true,terminals:[{conductor:'L',endpoint}]}],
  }));
  await page.goto('/');
  await page.locator('.start-actions').getByRole('button',{name:/^Projekt megnyitása/}).click();
  const chooser=page.waitForEvent('filechooser');
  await page.getByRole('button',{name:'Projektfájl kiválasztása',exact:true}).click();
  await (await chooser).setFiles({name:'cabinet.vgecko',mimeType:'application/zip',buffer:Buffer.from(await (await encodeProject(doc)).arrayBuffer())});
  await page.getByRole('button',{name:'Mentés és export',exact:true}).click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:/PDF a megrendelőnek/}).click();
  const file=info.outputPath('cabinet.pdf');
  await (await download).saveAs(file);
  const loading=getDocument({data:new Uint8Array(await readFile(file)),useSystemFonts:true});
  try {
    const pdf=await loading.promise;
    const cabinet=await pdf.getPage(2);
    const text=(await cabinet.getTextContent()).items.map(item=>'str' in item ? item.str : '').join(' ').replace(/\s+/g,' ');
    expect(text).toContain('Kismegszakítók és áramköreik');
    expect(text).toMatch(/QF2 .*?Nincs hozzárendelve .*?QF10 B16 C3 East lights .*?QF10 B16 C4 West lights/);
    expect((await cabinet.getOperatorList()).fnArray).toContain(OPS.paintImageXObject);
    const drawing=await pdf.getPage(3);
    const labels=(await drawing.getTextContent()).items.map(item=>'str' in item ? item.str : '').join(' ');
    expect(labels).toContain('Egyvonalas kapcsolási rajz');
    expect(labels).toContain('QF10');
    expect(labels).not.toContain('Áramkörjegyzék');
    expect(drawing.view[2]).toBeCloseTo(594*72/25.4,0);
    const ops=(await drawing.getOperatorList()).fnArray;
    expect(ops).toContain(OPS.constructPath);
    expect(ops).not.toContain(OPS.paintImageXObject);
    expect(await pdf.getOutline()).toHaveLength(pdf.numPages);
  } finally { await loading.destroy(); }
});
