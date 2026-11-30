import type { jsPDF } from 'jspdf';
import { deviceLabel } from '../catalog';
import { getCircuitPhaseConnections } from '../data/circuitPhaseConnections';
import { isCircuitProtectionDevice } from '../data/floorRouteProtection';
import type { BoardIssue } from '../data/boardPlacement';
import { getLocale, t } from '../i18n';
import { cabinetImage } from '../products/cabinetImage';
import type { Board, Device, ProjectData, ProjectDocument } from '../types';

export function protectionRows(data: ProjectData, board: Board) {
  const placed = new Set(board.rows.flatMap(row => row.placements.map(p => p.deviceId)));
  const breakers = data.devices.filter(device => isCircuitProtectionDevice(device) && (placed.has(device.id) || device.boardId === board.id));
  const assignments = new Map(breakers.map(device => [device.id, new Map<string,string[]>()]));
  for (const circuit of data.circuits) {
    for (const item of getCircuitPhaseConnections(data, circuit)) {
      if (item.boardId !== board.id) continue;
      const endpoints = item.kind === 'connected' ? [item.endpoint] : item.conflictingEndpoints;
      for (const endpoint of endpoints) {
        if (endpoint.kind !== 'device') continue;
        const circuits = assignments.get(endpoint.deviceId);
        const label = item.kind === 'unresolved' ? `${t('Tisztázandó')} · ${circuit.name}` : circuit.name;
        if (circuits && (!circuits.has(circuit.id) || item.kind === 'unresolved')) circuits.set(circuit.id, [circuit.code, label]);
      }
    }
  }
  const compare = new Intl.Collator(getLocale(), { numeric:true }).compare;
  return breakers.sort((a,b) => compare(a.code,b.code)).flatMap(device => {
    const circuits = [...assignments.get(device.id)!.values()].sort((a,b) => compare(a[0],b[0]));
    return (circuits.length ? circuits : [['—',t('Nincs hozzárendelve')]]).map(([code,name]) => [device.code, compactRating(device), code, name]);
  });
}

export function compactRating(device: Device) {
  const e = device.electrical, product = device.product;
  if (e?.role === 'terminal' && e.poles.length) return [...new Set(e.poles)].join('/');
  const current = e?.currentA ?? product?.currentA, curve = e?.curve ?? product?.curve;
  const residual = e?.residualCurrentMa ?? product?.residualCurrentMa;
  if (current !== undefined) return [curve ? `${curve}${current}` : `${current} A`, residual !== undefined ? `${residual} mA` : ''].filter(Boolean).join(' · ');
  return device.rating || e?.poles.join('/') || deviceLabel(device);
}

export type CabinetPicture = { data: string; aspect: number };
type CabinetOptions = {
  pdf:jsPDF; doc:ProjectDocument; data:ProjectData; board:Board; issues:BoardIssue[];
  newPage:() => void;
  picture:(source:string) => Promise<CabinetPicture | undefined>;
  short:(value:string, width:number, size:number) => string;
};

export async function printClientCabinet({pdf,doc,data,board,issues,newPage,picture,short}:CabinetOptions) {
  const ink='#213c49', muted='#627681', teal='#087e78', rule='#bdcccd';
  const left=18, railWidth=214, right=244, tableWidth=158, cols=[32,24,22,80];
  const devices = new Map(data.devices.map(d => [d.id,d]));
  const put = (label:string,x:number,y:number,size:number,color=ink, align:'left'|'center'|'right'='left') => {
    pdf.setFontSize(size); pdf.setTextColor(color); pdf.text(label,x,y,{align});
  };
  const ruleAt = (x:number,y:number,w:number) => { pdf.setDrawColor(rule); pdf.setLineWidth(.16); pdf.line(x,y,x+w,y); };
  const drawPicture = async (source:string|undefined,x:number,y:number,w:number,h:number) => {
    if (!source || w <= 0) return false;
    const image = await picture(source);
    if (!image) return false;
    const width=Math.min(w,h*image.aspect), height=width/image.aspect;
    pdf.addImage(image.data,'PNG',x+(w-width)/2,y+(h-height)/2,width,height,undefined,'FAST');
    return true;
  };
  const sourceFor = (device:Device) => (device.planImage && doc.assets[device.planImage.assetId]?.data) || cabinetImage(device.product)?.image || device.photoIds.map(id=>doc.assets[id]?.data).find(Boolean);
  const accessories=data.devices.filter(d=>d.boardId===board.id && d.product?.mounting==='accessory');
  const cards = [
    ...(board.product ? [{title:t('Elosztószekrény'), model:[board.product.range,board.product.reference].filter(Boolean).join(' · '), source:cabinetImage(board.product)?.image}] : []),
    ...accessories.map(d=>({title:`${d.code} · ${d.name}`,model:d.model || d.product!.reference,source:sourceFor(d)})),
  ];
  const compareRows = protectionRows(data,board);
  pdf.setFontSize(9);
  const wrapped = compareRows.map(row => row.map((v,i)=>pdf.splitTextToSize(v || '—',cols[i]-4) as string[]));
  let rail=0, card=0, record=0, line=0, notePending=false;
  do {
    newPage();
    let y=68;
    put(t('Modulkiosztás'),left,y,14);
    y+=14;
    while (rail < board.rows.length && y + 55 <= 276) {
      const row=board.rows[rail++];
      const used=row.placements.reduce((sum,p)=>sum+(devices.get(p.deviceId)?.moduleWidth ?? 1),0);
      put(short(row.name,railWidth-64,11),left,y,11);
      put(t('{used} / {capacity} modul',{used:used.toLocaleString(getLocale(),{maximumFractionDigits:3}),capacity:row.capacity}),left+railWidth,y,9,muted,'right');
      const pitch=railWidth/Math.max(1,row.capacity), top=y+4, h=45;
      pdf.setDrawColor(rule); pdf.setFillColor('#f2f5f5'); pdf.rect(left,top,railWidth,h,'FD');
      for(let n=0;n<row.capacity;n++) {
        if(n) pdf.line(left+n*pitch,top,left+n*pitch,top+h);
        if(row.capacity<=36 || n%5===0) put(String(n+1),left+(n+.5)*pitch,top+h+4.5,7,muted,'center');
      }
      for(const placement of row.placements) {
        const d=devices.get(placement.deviceId); if (!d) continue;
        const start=Math.max(0,placement.start),end=Math.min(row.capacity,placement.start+(d.moduleWidth ?? 1));
        const w=(end-start)*pitch,x=left+start*pitch;
        if(w<=.4) continue;
        const invalid=issues.some(i=>i.deviceId===d.id && i.rowId===row.id);
        pdf.setFillColor('#ffffff'); pdf.setDrawColor(invalid?'#ca4838':rule); pdf.rect(x+.12,top+.12,w-.24,h-.24,'FD');
        const photo=await drawPicture(sourceFor(d),x+.7,top+1.5,w-1.4,29);
        if (!photo) put(short(deviceLabel(d),Math.max(0,w-1),7),x+w/2,top+17,7,muted,'center');
        if (photo && !d.planImage && cabinetImage(d.product)?.illustrative) notePending=true;
        ruleAt(x+.45,top+32,Math.max(0,w-.9));
        put(short(d.code,Math.max(0,w-1),9),x+w/2,top+37.5,9,ink,'center');
        put(short(compactRating(d),Math.max(0,w-1),7.5),x+w/2,top+42.6,7.5,muted,'center');
      }
      y+=67;
    }
    if (notePending) { put(t('A katalógusban családképpel jelölt készülékeket termékcsalád-fotó szemlélteti.'),left,y-1,8,muted); y+=7; notePending=false; }
    while (rail===board.rows.length && card<cards.length && y+32<=279) {
      ruleAt(left,y,railWidth);
      for(let col=0;col<2 && card<cards.length;col++){
        const c=cards[card++], x=left+col*110;
        await drawPicture(c.source,x,y+3,27,27);
        const tx=c.source?x+30:x, tw=c.source?73:103;
        pdf.setFontSize(9);
        const names=pdf.splitTextToSize(c.title,tw) as string[];
        put(names.slice(0,3).join('\n'),tx,y+9,9);
        put(short(c.model,tw,8),tx,y+24,8,muted);
      }
      y+=35;
    }
    put(t('Kismegszakítók és áramköreik'),right,68,14);
    pdf.setFillColor('#e9f2f1'); pdf.rect(right,78,tableWidth,10,'F');
    let x=right;
    [t('Kismegszakító'),t('Védelem'),t('Áramkör'),t('Megnevezés')].forEach((s,i)=>{put(s,x+2,84.5,8,teal);x+=cols[i];});
    let rowY=88;
    if(!wrapped.length) put(t('Nincs rögzített adat.'),right+2,rowY+8,9,muted);
    while(record<wrapped.length && rowY+10<=278) {
      const cells=wrapped[record], lines=Math.max(...cells.map(c=>c.length));
      const remaining=lines-line, fit=Math.floor((278-rowY-5)/4.2);
      const count=Math.min(remaining,fit);
      const h=Math.max(14.4,count*4.2+5);
      if(h>278-rowY) break;
      if(record%2){pdf.setFillColor('#f6f9f9');pdf.rect(right,rowY,tableWidth,h,'F');}
      let cellX=right;
      cells.forEach((v,i)=>{put(v.slice(line,line+count).join('\n'),cellX+2,rowY+6.5,9);cellX+=cols[i];});
      ruleAt(right,rowY+h,tableWidth);rowY+=h;line+=count;
      if(line===lines){record++;line=0;}
    }
  } while(rail<board.rows.length || card<cards.length || record<wrapped.length);
}
