// Meghívó link készítése e-mail szolgáltatás nélkül.
// A LibreChat saját invite-user parancsa e-mail beállítás nélkül leáll; ez ugyanazt a
// meghívó tokent hozza létre, csak a linket kiírja. A konténerben fut (/app a munkakönyvtár):
//   docker compose exec -T librechat node - <email> < scripts/librechat/invite-link.js
const path = require('path');
const mongoose = require('mongoose');
require('module-alias')({ base: path.resolve('/app/api') });
const { createInvite } = require('@librechat/api');
const { User } = require('@librechat/data-schemas').createModels(mongoose);
const { createToken, findToken } = require('/app/api/models');
const connect = require('/app/config/connect');

(async () => {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!email.includes('@')) {
    console.error('Használat: invite-link.js <email>');
    process.exit(1);
  }
  await connect();
  if (await User.findOne({ email })) {
    console.error(`Már van fiók ezzel a címmel: ${email}`);
    process.exit(1);
  }
  const token = await createInvite(email, { createToken, findToken });
  if (typeof token !== 'string') {
    console.error('Nem sikerült meghívó tokent létrehozni.');
    process.exit(1);
  }
  console.log(`${process.env.DOMAIN_CLIENT}/register?token=${token}`);
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
