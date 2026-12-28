// Crea los dos usuarios iniciales en Supabase Auth.
// Uso:
//   SUPABASE_URL=https://xxx.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=... node supabase/scripts/seed_auth.mjs
// Opcional: SEED_CHOFER_PASSWORD / SEED_PATRIMONIAL_PASSWORD / MAIL_CHOFER / MAIL_PATRIMONIAL

const URL = process.env.SUPABASE_URL?.replace(/\/$/, "");
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !SERVICE) {
  console.error("Defina SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const headers = {
  apikey: SERVICE,
  Authorization: `Bearer ${SERVICE}`,
  "Content-Type": "application/json",
};

async function findUser(email) {
  const res = await fetch(`${URL}/auth/v1/admin/users`, { headers });
  if (!res.ok) throw new Error(`Listar usuarios: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return (data.users ?? []).find((u) => u.email?.toLowerCase() === email.toLowerCase()) ?? null;
}

const users = [
  {
    email: process.env.MAIL_CHOFER ?? "chofer@ugelchurcampa.gob.pe",
    password: process.env.SEED_CHOFER_PASSWORD ?? "Amarok2026!",
    user_metadata: {
      username: "manzoni",
      nombre: "PEREZ QUINTANO, MANZONI",
      rol: "CHOFER",
      persona_id: "1",
    },
  },
  {
    email: process.env.MAIL_PATRIMONIAL ?? "controlpatrimonial@ugelchurcampa.gob.pe",
    password: process.env.SEED_PATRIMONIAL_PASSWORD ?? "Patrimonio2026!",
    user_metadata: {
      username: "patrimonial",
      nombre: "CONTROL PATRIMONIAL",
      rol: "PATRIMONIAL",
    },
  },
];

for (const u of users) {
  const existing = await findUser(u.email);
  if (existing) {
    const res = await fetch(`${URL}/auth/v1/admin/users/${existing.id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        password: u.password,
        email_confirm: true,
        user_metadata: u.user_metadata,
      }),
    });
    if (!res.ok) throw new Error(`Actualizar ${u.email}: ${res.status} ${await res.text()}`);
    console.log(`Actualizado: ${u.email} (${u.user_metadata.rol})`);
  } else {
    const res = await fetch(`${URL}/auth/v1/admin/users`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        email: u.email,
        password: u.password,
        email_confirm: true,
        user_metadata: u.user_metadata,
      }),
    });
    if (!res.ok) throw new Error(`Crear ${u.email}: ${res.status} ${await res.text()}`);
    console.log(`Creado: ${u.email} (${u.user_metadata.rol})`);
  }
}
console.log("Listo. El trigger on_auth_user_created sincroniza public.profiles.");
