const admin = require('firebase-admin');
const crypto = require('node:crypto');

if (!admin.apps.length) {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) throw new Error('Falta FIREBASE_SERVICE_ACCOUNT');
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT))
  });
}
const db = admin.firestore();
const HOSTALES = new Set(['Mencey', 'La Molina', 'La Hostería', 'Milema', 'Casa Lima', 'María Cristina']);
const sello = () => admin.firestore.FieldValue.serverTimestamp();
const hash = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const nombreClave = (v) => String(v || '').replace(/\s*\*+\s*$/, '').replace(/\s*\(\s*\d+\s*a[ñn]os?\s*\)\s*$/i, '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g,' ').trim().toUpperCase();
const fechaDoc = (v) => String(v || '').slice(0,10);
function fechaValida(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y,m,d] = s.split('-').map(Number);
  const x = new Date(Date.UTC(y,m-1,d));
  return x.getUTCFullYear()===y && x.getUTCMonth()===m-1 && x.getUTCDate()===d;
}
function periodo(f) {
  const [y,m,d] = f.split('-').map(Number);
  return `${y}_${m}_${d<=15?1:2}`;
}
function siguiente(q) {
  const [y,m,k] = q.split('_').map(Number);
  return k===1 ? `${y}_${m}_2` : m===12 ? `${y+1}_1_1` : `${y}_${m+1}_1`;
}
const personaClave = (p) => nombreClave(p.nombre)+'|'+fechaDoc(p.fnac);
const identidad = (h,p) => nombreClave(h.nombre)===nombreClave(p.nombre) && fechaDoc(h.fnac)===p.fnac;
function comienzaHasta(h,f) {
  return fechaValida(fechaDoc(h.fecha_entrada)) && fechaDoc(h.fecha_entrada)<=f;
}
function coincideEnFecha(h,f) {
  return comienzaHasta(h,f) && (!h.fecha_salida || (fechaValida(fechaDoc(h.fecha_salida)) && fechaDoc(h.fecha_salida)>=f));
}
const datos = (s) => s.docs.map(d=>({...d.data(),id:d.id,ref:d.ref}));
class Revision extends Error {}
function revisar(msg) { throw new Revision(msg); }
function validarPersona(p, fecha) {
  return p && typeof p.nombre==='string' && p.nombre.length<=100 &&
    /^[\p{L}\p{M}’'\-]+(?:\s+[\p{L}\p{M}’'\-]+)+$/u.test(p.nombre) &&
    fechaValida(p.fnac) && p.fnac<=fecha &&
    Number(fecha.slice(0,4))-Number(p.fnac.slice(0,4))<=120;
}

module.exports = async function handler(req,res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type, X-Automation-Secret');
  if(req.method==='OPTIONS')return res.status(204).end();
  if(req.method!=='POST')return res.status(405).json({ok:false,error:'Método no permitido'});
  if(!process.env.AUTOMATION_SECRET || req.headers['x-automation-secret']!==process.env.AUTOMATION_SECRET)
    return res.status(401).json({ok:false,error:'No autorizado'});
  const {tipo,hostalOrigen,hostal,fecha,personas}=req.body||{};
  if(tipo!=='TRASLADO' || !HOSTALES.has(hostalOrigen) || !HOSTALES.has(hostal) || hostalOrigen===hostal || !fechaValida(fecha) ||
     !Array.isArray(personas) || personas.length<1 || personas.length>100)
    return res.status(400).json({ok:false,error:'Datos de traslado inválidos; se necesitan origen, destino distintos y fecha válida'});
  const limpias=personas.map(p=>({nombre:String(p?.nombre||'').replace(/\s+/g,' ').trim(),fnac:String(p?.fnac||'').trim()}));
  if(limpias.some(p=>!validarPersona(p,fecha)))return res.status(400).json({ok:false,error:'Identidad o fecha de nacimiento inválida'});
  const unicas=[...new Map(limpias.map(p=>[personaClave(p),p])).values()].sort((a,b)=>personaClave(a).localeCompare(personaClave(b)));
  const quincena=periodo(fecha);
  const next=siguiente(quincena);
  const huella=hash(['TRASLADO',hostalOrigen,hostal,fecha,unicas.map(personaClave)]);
  const col=db.collection('huespedes'), evento=db.collection('eventos_correo').doc(huella);
  try {
    const resultado=await db.runTransaction(async tx=>{
      const eventoSnap=await tx.get(evento);
      if(eventoSnap.exists)return {duplicado:true,procesados:eventoSnap.data().procesados||[]};
      const [snap,posterior]=await Promise.all([
        tx.get(col.where('quincena','==',quincena)),
        tx.get(col.where('quincena','==',next))
      ]);
      const registros=datos(snap), futuros=datos(posterior);
      // Se valida el grupo completo antes de escribir ninguna estancia.
      // Si una identidad, fecha o copia posterior es ambigua, no se divide la familia.
      const planes=[];
      for(const p of unicas){
        const clave=nombreClave(p.nombre);
        const candidatos=registros.filter(h=>identidad(h,p));
        const sinFnac=registros.filter(h=>nombreClave(h.nombre)===clave && !fechaDoc(h.fnac) && coincideEnFecha(h,fecha));
        if(sinFnac.length)revisar('Hay registros homónimos sin fecha de nacimiento. Confirmar identidad antes de trasladar.');
        const activos=candidatos.filter(h=>coincideEnFecha(h,fecha));
        const origen=activos.filter(h=>h.hostal===hostalOrigen);
        const destino=activos.filter(h=>h.hostal===hostal);
        if(origen.length!==1)revisar('No existe una única estancia de origen verificable (nombre, nacimiento, hostal y fecha).');
        const src=origen[0];
        if(destino.length===1 && activos.length===2 && fechaDoc(src.fecha_salida)===fecha &&
          fechaDoc(destino[0].fecha_entrada)===fecha) {
          planes.push({p,src,ya:true});continue;
        }
        if(activos.length!==1 || destino.length)revisar('Hay una estancia simultánea o una coincidencia ambigua. No se ha registrado el traslado.');
        if(src.fecha_salida && fechaDoc(src.fecha_salida)!==fecha)revisar('La estancia de origen tiene salida futura. Confirmar si debe conservarse antes del traslado.');
        if(src.picnic || src.sin_alojamiento || Number(src.min_dias||0)>0)revisar('La estancia de origen tiene condiciones especiales de facturación. Revisar antes de dividirla.');
        const posteriores=futuros.filter(h=>identidad(h,p) || (nombreClave(h.nombre)===clave && !fechaDoc(h.fnac)));
        if(posteriores.length)revisar('Ya hay registros de esta identidad en la quincena siguiente. Revisar su continuidad antes de un traslado retroactivo.');
        // Un registro del destino con fecha de entrada posterior también puede
        // representar un movimiento programado. No crear un solapamiento.
        if(candidatos.some(h=>h.id!==src.id && fechaDoc(h.fecha_entrada)>fecha))
          revisar('Hay otra estancia programada para esta persona. Revisar fechas antes de trasladar.');
        const destId='traslado_'+hash([src.estancia_id||src.id,fecha,hostal]);
        if(registros.some(h=>h.id===destId))revisar('Ya existe una estancia de destino con esa referencia. Revisar antes de duplicarla.');
        planes.push({p,src,destId,ya:false});
      }
      const procesados=[];
      for(const plan of planes){
        const {p,src,destId,ya}=plan;
        if(ya){procesados.push({nombre:p.nombre,accion:'traslado ya registrado'});continue;}
        // Salida exclusiva: la última noche de origen es la anterior al traslado.
        tx.update(src.ref,{fecha_salida:fecha,actualizado_en:sello()});
        const data={
          id:destId, estancia_id:destId, nombre:src.nombre||p.nombre,
          nombre_normalizado:nombreClave(src.nombre||p.nombre), fnac:p.fnac,
          hostal, fecha_entrada:fecha, fecha_salida:'',
          cabeza:Boolean(src.cabeza), picnic:false, min_dias:0, snack_dias:0,
          importado:false, orden:registros.length+procesados.length,
          tipo_manual:src.tipo_manual||'', sin_snack:Boolean(src.sin_snack),
          sin_alojamiento:false, quincena,
          traslado_desde:hostalOrigen, estancia_origen:src.estancia_id||src.id,
          creado_en:sello(), actualizado_en:sello()
        };
        tx.set(col.doc(destId),data);
        procesados.push({nombre:p.nombre,accion:'traslado registrado'});
      }
      tx.set(evento,{tipo:'TRASLADO',hostalOrigen,hostal,fecha,quincena,procesados,creado_en:sello(),actualizado_en:sello()});
      return {duplicado:false,procesados};
    });
    return res.status(200).json({ok:true,quincena,duplicado:resultado.duplicado,procesados:resultado.procesados});
  }catch(error){
    if(error instanceof Revision)return res.status(409).json({ok:false,requiereRevision:true,error:error.message});
    console.error('Error en traslado:',error);
    return res.status(500).json({ok:false,error:'No se pudo procesar el traslado'});
  }
};
