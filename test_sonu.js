const mongoose = require('mongoose');
require('dotenv').config({ path: 'd:/Pankaj/Software/Server/.env' });

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  require('./src/models/Sauda.model');
  const Party = require('./src/models/Party.model');
  const Invoice = require('./src/models/Invoice.model');
  const Pugga = require('./src/models/Pugga.model');
  const InvoiceSauda = require('./src/models/InvoiceSauda.model');

  const party = await Party.findOne({ partyName: 'Sonu Bhai' });
  const invoices = await Invoice.find({ partyId: party._id, isDeleted: false, isMetalPalta: { $ne: true } });

  let diffSum = 0;
  for (const inv of invoices) {
    const puggas = await Pugga.find({ invoiceId: inv._id, isDeleted: false });
    const cuts1 = await InvoiceSauda.find({ invoiceId: inv._id, isDeleted: false });
    const cuts2 = await InvoiceSauda.find({ invoiceId: inv._id, isDeleted: false }).populate('saudaId');

    const totalF = puggas.reduce((s, p) => s + (Number(p.weight) * Number(p.touch) / 100), 0);
    const cutF1 = cuts1.reduce((s, c) => s + (c.fine || 0), 0);
    const cutF2 = cuts2.filter(c => c.saudaId).reduce((s, c) => s + (c.fine || 0), 0);

    if (cutF1 !== cutF2) {
      console.log('Invoice', inv.invoiceNo, 'totalFine:', totalF, 'cutF1 (all cuts):', cutF1, 'cutF2 (only populated):', cutF2, 'diff:', cutF1 - cutF2);
      diffSum += (cutF1 - cutF2);
    }
  }

  console.log('Total difference:', diffSum);
  process.exit(0);
}

run().catch(e => { console.error(e); process.exit(1); });
