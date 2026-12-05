'use strict';
// Fill an EMPTY database with made-up sub-agents so you can try the app.
// Never run this on your real data: it refuses if any sub-agent already exists.
const repo = require('../lib/db');
const { storage } = require('../lib/files');

const towns = [
  ['Nairobi CBD', 'Nairobi', -1.2864, 36.8231, ['Kenyatta Ave Point', 'Moi Avenue Xpress', 'Tom Mboya Pay Point', 'River Road Agency', 'Kimathi St Money Point', 'Luthuli Ave Agency']],
  ['Rongai', 'Kajiado', -1.3962, 36.7594, ['Rongai Cash Hub', 'Tuskys Lane Agency', 'Rongai Stage Agency', 'Kware Pay Point']],
  ['Westlands', 'Nairobi', -1.2676, 36.8108, ['Sarit Money Point', 'Westlands Square Agency']],
  ['Mombasa', 'Mombasa', -4.0435, 39.6682, ['Nyali Pay Point', 'Digo Road Agency', 'Bamburi Money Point', 'Likoni Ferry Agency']],
  ['Nakuru', 'Nakuru', -0.3031, 36.0800, ['Westside Agencies', 'Kenyatta Lane Agency', 'Naivasha Road Point']],
  ['Kisumu', 'Kisumu', -0.0917, 34.7680, ['Lakeview Money Point', 'Oginga Odinga St Agency']],
  ['Eldoret', 'Uasin Gishu', 0.5143, 35.2698, ['Uganda Road Agency', 'Langas Pay Point']],
  ['Thika', 'Kiambu', -1.0333, 37.0693, ['Thika Town Agency', 'Makongeni Pay Point']],
  ['Maasai Mara', 'Narok', -1.4061, 35.0119, ['Talek Mara Agency', 'Sekenani Gate Agency']],
  ['Malindi', 'Kilifi', -3.2192, 40.1169, ['Lamu Road Pay Point']],
  ['Garissa', 'Garissa', -0.4532, 39.6461, ['Garissa Main St Agency']],
];
const statuses = ['Active', 'Active', 'Active', 'Active', 'Active', 'Active', 'Suspended', 'Active', 'Closed'];
const owners = ['Peter Otieno', 'Jane Wanjiku', 'Ali Hassan', 'Grace Akinyi', 'John Kamau', 'Mary Njeri', 'Daniel Kiprop', 'Fatuma Omar'];

// A tiny valid PDF so the demo has something to download.
function demoPdf(title) {
  const text = `Demo document: ${title}`.replace(/[()\\]/g, '');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 18 Tf 60 760 Td (${text}) Tj ET`;
  objs[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

(async () => {
  const d = await repo.ready();
  if ((await d.get('SELECT COUNT(*) AS n FROM sub_agents')).n > 0) {
    console.error('The database already has sub-agents. Demo data is only added to an empty database.');
    process.exit(1);
  }
  const agreements = await repo.categoryByName('Agreements');
  let n = 0;
  for (const [area, county, lat, lng, names] of towns) {
    for (const name of names) {
      const jitter = () => (Math.sin(n * 12.9898) * 43758.5453 % 1) * 0.02;
      const a = await repo.insertAgent(String(104012 + n * 17), String(300301 + n * 13), {
        name, status: statuses[n % statuses.length], owner: owners[n % owners.length], operator: owners[(n + 3) % owners.length],
        phone: `07${String(11000000 + n * 731921).slice(0, 8)}`, area, county, landmark: '', lat: lat + jitter(), lng: lng + jitter(),
      });
      if (n % 2 === 0) {
        const pdf = demoPdf(`Agreement - ${name}`);
        const stored = await storage.save('pdf', pdf, 'application/pdf');
        await repo.createDocument({ agentId: a.id, category: { id: agreements.id }, title: 'Signed agreement',
          file: { name: 'Signed agreement.pdf', stored, mime: 'application/pdf', size: pdf.length }, userId: null });
      }
      n++;
    }
  }
  console.log(`Added ${n} demo sub-agents. Delete the data folder to start fresh before real use.`);
  await repo.close();
})().catch(e => { console.error(e.message); process.exit(1); });
