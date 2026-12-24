export const code = async (inputs) => {
  const {
    tipo,
    hostal,
    hostalOrigen,
    fecha,
    personas,
    ok
  } = inputs;

  const secret =
    String(inputs.secret || '').trim();

  if (!ok) {
    if (inputs.requiereRevision === true || inputs.requiereRevision === 'true') {
      throw new Error('REVISIÓN MANUAL: ' + (inputs.motivo || 'traslado no validado'));
    }
    return {
      ok: false,
      skip: true,
      motivo:
        inputs.motivo ||
        'El correo no fue reconocido por el paso 2'
    };
  }

  if (!secret) {
    throw new Error(
      'Falta la clave de automatización'
    );
  }

  if (
    !['INICIO', 'FIN', 'TRASLADO'].includes(tipo)
  ) {
    throw new Error(
      'Tipo de movimiento no válido'
    );
  }

  if (
    !hostal ||
    !fecha ||
    !Array.isArray(personas) ||
    personas.length === 0
  ) {
    throw new Error(
      'Los datos recibidos del paso 2 están incompletos'
    );
  }

  if (tipo === 'TRASLADO' && (!hostalOrigen || hostalOrigen === hostal)) {
    throw new Error('REVISIÓN MANUAL: falta origen/destino inequívoco');
  }
  const endpoint = tipo === 'TRASLADO' ? 'traslado' : 'movimiento';
  const response = await fetch(
    'https://urpi-facturacion.vercel.app/api/' + endpoint,
    {
      method: 'POST',

      headers: {
        'Content-Type': 'application/json',
        'X-Automation-Secret': secret
      },

      body: JSON.stringify({
        tipo,
        hostal,
        ...(tipo === 'TRASLADO' ? {hostalOrigen} : {}),
        fecha,
        personas
      })
    }
  );

  let data;

  try {
    data = await response.json();
  } catch (error) {
    throw new Error(
      `La API respondió con contenido no válido (HTTP ${response.status})`
    );
  }

  if (!response.ok || !data.ok) {
    throw new Error(
      data.error ||
      `Error HTTP ${response.status}`
    );
  }

  return {
    ok: true,
    tipo,
    hostal,
    fecha,
    duplicado: Boolean(data.duplicado),
    quincena: data.quincena,
    procesados: data.procesados || []
  };
};