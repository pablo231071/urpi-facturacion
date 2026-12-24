export const code = async (inputs) => {
  const subject = String(inputs.subject || '').trim();
  const from = String(inputs.from || '').trim();
  const html = String(inputs.html || '');
  const body = String(inputs.body || '').trim();

  function limpiarTexto(valor) {
    return String(valor || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>|<\/div>|<\/li>|<\/tr>|<\/h\d>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, (_, numero) =>
        String.fromCharCode(Number(numero))
      )
      .replace(/\r/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function normalizar(valor) {
    return limpiarTexto(valor)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Z0-9]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  }

  function fechaISO(valor) {
    const match = String(valor || '').match(
      /(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/
    );

    if (!match) return '';

    const dia = Number(match[1]);
    const mes = Number(match[2]);
    const ano = Number(match[3]);

    const comprobacion = new Date(
      Date.UTC(ano, mes - 1, dia)
    );

    if (
      comprobacion.getUTCFullYear() !== ano ||
      comprobacion.getUTCMonth() !== mes - 1 ||
      comprobacion.getUTCDate() !== dia
    ) {
      return '';
    }

    return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
  }

  const textoHtml = limpiarTexto(html);
  const textoBody = limpiarTexto(body);

  const esRemitenteCear =
    /@(?:[\w.-]+\.)?cear\.es\b/i.test(from);

  const esRemitenteUrpi =
    /@(?:[\w.-]+\.)?urpihospedajes\.com\b/i.test(from);

  const asuntoEsFin =
    /\bFIN\s+(?:DE\s+)?ESTANCIA\b/i.test(subject);

  const asuntoEsInicio =
    /\bINICIO\s+(?:DE\s+)?ESTANCIA\b/i.test(subject);

  if (!esRemitenteCear && !esRemitenteUrpi) {
    return {
      ok: false,
      motivo: 'El remitente no pertenece a CEAR ni a URPI',
      from,
      subject
    };
  }


  // Traslados: formato independiente, nunca inferir origen/destino ni
  // ejecutar el contenido citado de un correo de revocación/respuesta.
  const asuntoEsTraslado = /\b(?:CAMBIO\s+(?:DE\s+)?HOSTAL|TRASLADO(?:\s+(?:DE\s+)?HOSTAL)?)\b/i.test(subject);

  if (asuntoEsTraslado) {
    const pendiente = (motivo) => ({
      ok: false, tipo: 'TRASLADO', requiereRevision: true, motivo, subject, from
    });

    const corteTexto = /(?:^|\n)\s*(?:[_-]{5,}\s*(?:\n|$)|(?:DE|FROM|ASUNTO|SUBJECT|ENVIADO|SENT):\s|EL\s+.+ESCRIBI[ÓO]:)/im;
    const corteHtml = /<blockquote\b|<[^>]+(?:id|class)=["'][^"']*(?:divRplyFwdMsg|gmail_quote|yahoo_quoted)[^"']*["'][^>]*>/i;
    const htmlNuevo = html.split(corteHtml)[0];
    const textoNuevo = (textoBody || limpiarTexto(htmlNuevo)).split(corteTexto)[0];
    const encabezado = textoNuevo.split(/\bNOMBRE\s+Y\s+APELLIDOS?\b|\bFECHA\s+(?:DE\s+)?NAC(?:IMIENTO)?\b/i)[0];
    const aviso = normalizar(subject + ' ' + encabezado);

    if (/\b(?:REVOC\w*|ANUL\w*|CANCEL\w*|APLAZ\w*|SIN EFECTO|NO SE (?:REALIZ\w*|EFECTU\w*|TRASLAD\w*)|SE QUEDA(?:N)?|NO CAMBI\w*)\b/.test(aviso)) {
      return pendiente('Aviso de revocación/cancelación o aplazamiento: revisar el traslado previo; no se ha aplicado ningún cambio.');
    }
    const aliases = [
      ['Mencey', /\bMENCEY\b/],
      ['La Molina', /\bMOLINA\b/],
      ['La Hostería', /\bHOSTERIA\b/],
      ['Milema', /\bMILEMA\b/],
      ['Casa Lima', /\bLIMA\b/],
      ['María Cristina', /\b(?:MARIA|M A|MA)\s+CRISTINA\b/]
    ];
    const nombreHostal = (s) => aliases.find(([,p])=>p.test(s))?.[0] || '';
    const recurso = '(?:(?:HOSTAL|CASA)\\s+)?(?:MENCEY|(?:LA\\s+)?MOLINA|(?:LA\\s+)?HOSTERIA|MILEMA|LIMA|(?:MARIA|M A|MA)\\s+CRISTINA)';
    const rutas = [
      ...aviso.matchAll(new RegExp('\\b(?:CAMBIO\\s+(?:DE\\s+)?HOSTAL|TRASLADO(?:\\s+(?:DE\\s+)?HOSTAL)?)\\s+(?:DESDE|DE)\\s+('+recurso+')\\s+(?:A|HACIA|AL)\\s+('+recurso+')\\b','g')),
      ...aviso.matchAll(new RegExp('\\b(?:HOSTAL\\s+)?ORIGEN\\s+('+recurso+')\\s+(?:HOSTAL\\s+)?DESTINO\\s+('+recurso+')\\b','g'))
    ].map(m=>[nombreHostal(m[1]),nombreHostal(m[2])]);
    const rutasUnicas = [...new Set(rutas.map(r=>JSON.stringify(r)))].map(r=>JSON.parse(r));
    if (rutasUnicas.length !== 1 || !rutasUnicas[0][0] || !rutasUnicas[0][1] || rutasUnicas[0][0] === rutasUnicas[0][1]) {
      return pendiente('No se pudo identificar un único origen y destino distintos en el correo nuevo.');
    }
    const [hostalOrigen,hostal] = rutasUnicas[0];
    const fechas = [...new Set((subject+' '+encabezado).match(/\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4}/g)||[])].map(fechaISO);
    const fechasUnicas = [...new Set(fechas)];
    if (fechasUnicas.length!==1 || !fechasUnicas[0]) return pendiente('No se pudo identificar una única fecha válida de traslado; no se usó la fecha de nacimiento ni la fecha de recepción.');
    const fecha=fechasUnicas[0];
    const grupos=[];
    let errorFilas=false;
    const limpiarPersona = (nombre, fnac) => {
      const n=limpiarTexto(nombre).replace(/\s+\*+\s*$/, '').replace(/\s+/g,' ').trim();
      const f=fechaISO(fnac);
      if(!esNombrePersonaValido(n) || !f || f>fecha || Number(fecha.slice(0,4))-Number(f.slice(0,4))>120) {
        errorFilas=true; return null;
      }
      return {nombre:n,fnac:f,cabeza:false,picnic:false};
    };
    for(const tabla of htmlNuevo.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
      let mapa=null;
      const grupo=[];
      for(const fila of tabla[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const celdas=[...fila[1].matchAll(/<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)].map(m=>limpiarTexto(m[1]));
        if(!celdas.length) continue;
        const cab=encabezadoDe(celdas);
        if(cab && cab.indiceNacimiento>=0) { mapa=cab; continue; }
        if(!mapa || !celdas.some(Boolean)) continue;
        const n=mapa.indicesNombre.map(i=>celdas[i]||'').join(' ').trim();
        if(!n) { errorFilas=true; continue; }
        const p=limpiarPersona(n,celdas[mapa.indiceNacimiento]||'');
        if(p) grupo.push(p);
      }
      if(mapa) grupos.push(grupo);
    }
    // Texto explícitamente etiquetado, sin inferir nombres de prosa o citas.
    if(grupos.length===0) {
      const grupo=[];
      const etiquetas=[...textoNuevo.matchAll(/(?:^|\n)\s*(?:NOMBRE(?:\s+Y\s+APELLIDOS?)?|TITULAR)\s*[:\-]\s*([^\n]+)\n\s*FECHA\s+(?:DE\s+)?NAC(?:IMIENTO)?\.?\s*[:\-]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/gi)];
      for(const m of etiquetas){const p=limpiarPersona(m[1],m[2]);if(p)grupo.push(p);}
      if(grupo.length) grupos.push(grupo);
    }
    if(errorFilas || grupos.length!==1 || grupos[0].length===0) return pendiente('No se pudo validar una única lista completa de huéspedes con nombre y fecha de nacimiento.');
    const personas=[];
    const vistos=new Set();
    for(const p of grupos[0]) {
      const id=normalizar(p.nombre)+'|'+p.fnac;
      if(!vistos.has(id)) { vistos.add(id); personas.push(p); }
    }
    return {ok:true,tipo:'TRASLADO',hostalOrigen,hostal,fecha,personas,picnic:false,from,subject,requiereRevision:false};
  }

  if (!asuntoEsFin && !asuntoEsInicio) {
    return {
      ok: false,
      motivo: 'El asunto no indica un inicio o fin de estancia',
      from,
      subject
    };
  }

  const tipo = asuntoEsFin ? 'FIN' : 'INICIO';

  const HOSTALES = [
    {
      patron: /\bMENCEY\b/i,
      nombre: 'Mencey'
    },
    {
      patron: /\b(?:LA\s+)?MOLINA\b/i,
      nombre: 'La Molina'
    },
    {
      patron: /\b(?:LA\s+)?HOSTER[IÍ]A\b|\bHOSTER\b/i,
      nombre: 'La Hostería'
    },
    {
      patron: /\bMILEMA\b/i,
      nombre: 'Milema'
    },
    {
      patron: /\bCASA\s+LIMA\b|\bLIMA\b/i,
      nombre: 'Casa Lima'
    },
    {
      patron:
        /\bMAR[IÍ]A\s+CRISTINA\b|\bM[ªA]\.?\s*CRISTINA\b/i,
      nombre: 'María Cristina'
    }
  ];

  function detectarHostal(texto) {
    for (const item of HOSTALES) {
      if (item.patron.test(texto)) {
        return item.nombre;
      }
    }

    return null;
  }

  function segmentoMovimiento(texto) {
    const limpio = limpiarTexto(texto);

    const patron =
      tipo === 'FIN'
        ? /FIN\s+(?:DE\s+)?ESTANCIA/i
        : /INICIO\s+(?:DE\s+)?ESTANCIA/i;

    const indice = limpio.search(patron);

    if (indice < 0) {
      return limpio.slice(0, 1500);
    }

    return limpio.slice(
      Math.max(0, indice - 400),
      indice + 1800
    );
  }

  const segmento =
    segmentoMovimiento(textoBody || textoHtml);

  const hostal =
    detectarHostal(subject) ||
    detectarHostal(segmento);

  if (!hostal) {
    return {
      ok: false,
      motivo: 'No se pudo identificar el hostal',
      tipo,
      from,
      subject
    };
  }

  function extraerFechaMovimiento(texto) {
    const limpio = limpiarTexto(texto);

    const patronesPrioritarios =
      tipo === 'FIN'
        ? [
            /FECHA\s+(?:DE\s+)?(?:FIN|SALIDA)[^0-9]{0,40}(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/i,
            /FIN\s+(?:DE\s+)?ESTANCIA[^0-9]{0,250}(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/i,
            /(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})[^A-Z0-9]{0,100}FIN\s+(?:DE\s+)?ESTANCIA/i
          ]
        : [
            /FECHA\s+(?:DE\s+)?(?:INICIO|ENTRADA)[^0-9]{0,40}(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/i,
            /INICIO\s+(?:DE\s+)?ESTANCIA[^0-9]{0,250}(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/i,
            /(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})[^A-Z0-9]{0,100}INICIO\s+(?:DE\s+)?ESTANCIA/i
          ];

    for (const patron of patronesPrioritarios) {
      const coincidencia = limpio.match(patron);

      if (coincidencia) {
        const fecha = fechaISO(coincidencia[1]);
        if (fecha) return fecha;
      }
    }

    return '';
  }

  const fecha =
    extraerFechaMovimiento(subject) ||
    extraerFechaMovimiento(segmento) ||
    extraerFechaMovimiento(textoBody) ||
    extraerFechaMovimiento(textoHtml) ||
    fechaISO(subject);

  if (!fecha) {
    return {
      ok: false,
      motivo: 'No se pudo identificar la fecha del movimiento',
      tipo,
      hostal,
      from,
      subject
    };
  }

  const picnic =
    tipo === 'FIN' &&
    /\bPICNIC\b/i.test(segmento);

  const personas = [];

  function esCabeceraONoPersona(valor) {
    const n = normalizar(valor);

    if (!n) return true;

    const cabeceras = [
      'NOMBRE Y APELLIDO',
      'NOMBRE Y APELLIDOS',
      'NOMBRE',
      'APELLIDO',
      'APELLIDOS',
      'FECHA NAC',
      'FECHA NACIMIENTO',
      'FECHA DE NACIMIENTO',
      'NACIONALIDAD',
      'NIE',
      'PASAPORTE',
      'NIE PASAPORTE',
      'HORA',
      'FECHA HORA DE SALIDA',
      'FECHA DE SALIDA',
      'FECHA DE ENTRADA'
    ];

    if (cabeceras.includes(n)) {
      return true;
    }

    if (
      /^(BUENOS|BUENAS|HOLA|GRACIAS|SALUDOS|ATENTAMENTE)\b/
        .test(n)
    ) {
      return true;
    }

    if (
      /INICIO DE ESTANCIA|FIN DE ESTANCIA/
        .test(n)
    ) {
      return true;
    }

    return false;
  }


  function esNombrePersonaValido(valor) {
    const limpio = limpiarTexto(valor)
      .replace(
        /\s*\(\s*\d{1,3}\s*a(?:ñ|n)os?\s*\)\s*$/i,
        ''
      )
      .replace(/\s+/g, ' ')
      .trim();

    if (
      limpio.length < 4 ||
      limpio.length > 100
    ) {
      return false;
    }

    if (
      /[0-9@_:;,.!?/\\()[\]{}<>=]/.test(limpio)
    ) {
      return false;
    }

    if (
      !/^[A-Za-zÁÉÍÓÚÜÑÀÈÌÒÙÂÊÎÔÛÄËÏÖÜÇ'’-]+(?:[ \-–—][A-Za-zÁÉÍÓÚÜÑÀÈÌÒÙÂÊÎÔÛÄËÏÖÜÇ'’-]+)+$/u
        .test(limpio)
    ) {
      return false;
    }

    const palabras =
      limpio.split(/\s+/).filter(Boolean);

    if (
      palabras.length < 2 ||
      palabras.length > 8
    ) {
      return false;
    }

    const n = normalizar(limpio);

    if (
      /\b(?:FECHA|NAC|NACIMIENTO|NACIONALIDAD|NIE|PASAPORTE|HORA|INICIO|FIN|ESTANCIA|HOSTAL|HOTEL|HABITACION|ALMUERZO|DESAYUNO|CENA|TELEFONO|ESCRIBIO|ENTRARA|ACCEDERA|HABLAMOS|FAMILIA|UNIDAD|RECURSO|CORREO|SALUDOS|GRACIAS|BUENOS|BUENAS|MANANA|LUNES|MARTES|MIERCOLES|JUEVES|VIERNES|SABADO|DOMINGO)\b/
        .test(n)
    ) {
      return false;
    }

    return true;
  }

  function agregarPersona(nombre, fnac = '') {
    let nombreLimpio = limpiarTexto(nombre)
      .replace(/^[•*·\-–—]\s*/, '')
      .replace(
        /^(?:NOMBRE(?:\s+Y\s+APELLIDOS?)?|TITULAR)\s*[:\-]\s*/i,
        ''
      )
      .replace(/\s+/g, ' ')
      .trim();

    nombreLimpio = nombreLimpio
      .replace(
        /\s+(?:FECHA\s+(?:DE\s+)?NAC(?:IMIENTO)?\.?|NACIONALIDAD|NIE|PASAPORTE).*$/i,
        ''
      )
      .trim();

    if (nombreLimpio.length < 4) return;

    if (
      esCabeceraONoPersona(nombreLimpio) ||
      !esNombrePersonaValido(nombreLimpio)
    ) {
      return;
    }

    const fechaNacimiento =
      fechaISO(fnac);

    if (!fechaNacimiento) {
      return;
    }

    const nacimiento =
      new Date(`${fechaNacimiento}T12:00:00Z`);

    const movimiento =
      new Date(`${fecha}T12:00:00Z`);

    const edadAproximada =
      movimiento.getUTCFullYear() -
      nacimiento.getUTCFullYear();

    if (
      nacimiento > movimiento ||
      edadAproximada > 120
    ) {
      return;
    }

    const nombreNormalizado =
      normalizar(nombreLimpio);

    if (
      personas.some(
        (persona) =>
          normalizar(persona.nombre) ===
          nombreNormalizado
      )
    ) {
      return;
    }

    personas.push({
      nombre: nombreLimpio,
      fnac: fechaNacimiento,
      cabeza: false,
      picnic
    });
  }

  function encabezadoDe(celdas) {
    const textos =
      celdas.map(normalizar);

    const indiceNombre =
      textos.findIndex(
        (texto) =>
          texto === 'NOMBRE' ||
          texto.includes('NOMBRE Y APELLIDO') ||
          texto.includes('NOMBRE Y APELLIDOS')
      );

    const indiceApellido =
      textos.findIndex(
        (texto, indice) =>
          indice !== indiceNombre &&
          texto.includes('APELLIDO')
      );

    const indiceNacimiento =
      textos.findIndex(
        (texto) =>
          texto === 'FECHA NAC' ||
          (
            texto.includes('FECHA') &&
            texto.includes('NAC')
          )
      );

    if (indiceNombre < 0) return null;

    const nombreUnido =
      textos[indiceNombre].includes('APELLIDO');

    return {
      indicesNombre:
        nombreUnido || indiceApellido < 0
          ? [indiceNombre]
          : [indiceNombre, indiceApellido],
      indiceNacimiento
    };
  }

  // =====================================================
  // TABLAS HTML
  // =====================================================
  if (html) {
    const tablas = [
      ...html.matchAll(
        /<table\b[^>]*>([\s\S]*?)<\/table>/gi
      )
    ];

    for (const tabla of tablas) {
      const filas = [
        ...tabla[1].matchAll(
          /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
        )
      ];

      let mapa = null;
      const personasAntesDeTabla = personas.length;
      let encontroFormatoHorizontal = false;

      // -------------------------------------------------
      // PRIMER INTENTO:
      // Tabla horizontal tradicional de CEAR.
      // -------------------------------------------------
      for (const fila of filas) {
        const celdas = [
          ...fila[1].matchAll(
            /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi
          )
        ].map(
          (celda) => limpiarTexto(celda[1])
        );

        if (!celdas.length) continue;

        const posibleEncabezado =
          encabezadoDe(celdas);

        if (posibleEncabezado) {
          mapa = posibleEncabezado;
          continue;
        }

        if (mapa) {
          const nombre =
            mapa.indicesNombre
              .map(
                (indice) =>
                  celdas[indice] || ''
              )
              .filter(Boolean)
              .join(' ')
              .trim();

          if (!nombre) continue;

          const fnac =
            mapa.indiceNacimiento >= 0
              ? celdas[mapa.indiceNacimiento] || ''
              : '';

          if (!esCabeceraONoPersona(nombre)) {
            agregarPersona(nombre, fnac);
            encontroFormatoHorizontal = true;
          }

          continue;
        }

        // -----------------------------------------------
        // RESCATE PARA HTML DE CEAR:
        // Si la tabla pierde la asociación de cabeceras,
        // una fila con nombre + fecha de nacimiento sigue
        // pudiendo identificarse.
        // -----------------------------------------------
        if (celdas.length >= 2) {
          const indiceFnac =
            celdas.findIndex(
              (celda, indice) =>
                indice > 0 &&
                /^\s*\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4}\s*$/
                  .test(celda)
            );

          if (indiceFnac > 0) {
            const nombre =
              celdas
                .slice(0, indiceFnac)
                .filter(Boolean)
                .join(' ')
                .trim();

            if (
              nombre &&
              !esCabeceraONoPersona(nombre)
            ) {
              agregarPersona(
                nombre,
                celdas[indiceFnac]
              );

              encontroFormatoHorizontal = true;
            }
          }
        }
      }

      // -------------------------------------------------
      // SEGUNDO INTENTO:
      // Tabla vertical para correos de un único titular.
      // Solo se usa si esta tabla NO produjo personas
      // mediante el formato horizontal.
      // -------------------------------------------------
      if (
        personas.length === personasAntesDeTabla &&
        !encontroFormatoHorizontal
      ) {
        let nombreVertical = '';
        let fnacVertical = '';

        for (const fila of filas) {
          const celdas = [
            ...fila[1].matchAll(
              /<(?:td|th)\b[^>]*>([\s\S]*?)<\/(?:td|th)>/gi
            )
          ].map(
            (celda) => limpiarTexto(celda[1])
          );

          if (celdas.length < 2) continue;

          const etiqueta =
            normalizar(celdas[0]);

          const valor =
            celdas.slice(1).join(' ').trim();

          if (
            etiqueta === 'NOMBRE' ||
            etiqueta === 'NOMBRE Y APELLIDO' ||
            etiqueta === 'NOMBRE Y APELLIDOS' ||
            etiqueta === 'TITULAR'
          ) {
            const valorNormalizado =
              normalizar(valor);

            const pareceCabecera =
              /\bFECHA NAC\b|\bFECHA NACIMIENTO\b|\bNACIONALIDAD\b|\bNIE\b|\bPASAPORTE\b|\bHORA\b/
                .test(valorNormalizado);

            if (
              !pareceCabecera &&
              !esCabeceraONoPersona(valor)
            ) {
              nombreVertical = valor;
            }
          }

          if (
            etiqueta.includes('FECHA') &&
            etiqueta.includes('NAC') &&
            /\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4}/
              .test(valor)
          ) {
            fnacVertical = valor;
          }
        }

        if (nombreVertical) {
          agregarPersona(
            nombreVertical,
            fnacVertical
          );
        }
      }
    }
  }

  // =====================================================
  // TEXTO PLANO:
  // formatos "Nombre: ..." o
  // "Nombre y apellidos: ..."
  // =====================================================
  if (personas.length === 0) {
    const texto =
      textoBody || textoHtml;

    const patronEtiqueta =
      /(?:^|\n)\s*(?:NOMBRE(?:\s+Y\s+APELLIDOS?)?|TITULAR)\s*[:\-]\s*([^\n]{4,150})/gi;

    let coincidencia;

    while (
      (coincidencia =
        patronEtiqueta.exec(texto)) !== null
    ) {
      const desde =
        coincidencia.index;

      const cercania =
        texto.slice(
          desde,
          desde + 500
        );

      const nacimiento =
        cercania.match(
          /FECHA\s+(?:DE\s+)?NAC(?:IMIENTO)?\.?\s*[:\-]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})/i
        );

      agregarPersona(
        coincidencia[1],
        nacimiento
          ? nacimiento[1]
          : ''
      );
    }
  }

  // =====================================================
  // ÚLTIMO RECURSO PARA LISTADOS DE TEXTO
  // =====================================================
  if (
    personas.length === 0 &&
    textoBody
  ) {
    const lineas =
      textoBody
        .split('\n')
        .map((linea) =>
          linea.trim()
        )
        .filter(Boolean);

    for (
      let i = 0;
      i < lineas.length;
      i++
    ) {
      const linea =
        lineas[i];

      const fechaEnLinea =
        linea.match(
          /\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4}/
        );

      if (!fechaEnLinea) continue;

      // Evitar tomar la fecha del movimiento
      // como fecha de nacimiento.
      const posibleFecha =
        fechaISO(fechaEnLinea[0]);

      if (
        posibleFecha === fecha
      ) {
        continue;
      }

      const anterior =
        lineas[i - 1] || '';

      const mismaLinea =
        linea
          .replace(
            fechaEnLinea[0],
            ''
          )
          .replace(
            /^[A-Z0-9\-]{5,25}\s+/i,
            ''
          )
          .trim();

      const candidato =
        mismaLinea.length >= 4
          ? mismaLinea
          : anterior;

      if (
        candidato &&
        !/\b(?:FECHA|NACIMIENTO|NAC|NACIONALIDAD|NIE|PASAPORTE|INICIO|FIN|ESTANCIA)\b/i
          .test(candidato) &&
        !esCabeceraONoPersona(candidato)
      ) {
        agregarPersona(
          candidato,
          fechaEnLinea[0]
        );
      }
    }
  }

  if (personas.length === 0) {
    return {
      ok: false,
      motivo:
        'No se detectaron personas en el correo',
      tipo,
      hostal,
      fecha,
      picnic,
      from,
      subject
    };
  }

  function calcularEdad(
    fnac,
    fechaReferencia
  ) {
    if (!fnac) return -1;

    const nacimiento =
      new Date(
        `${fnac}T12:00:00Z`
      );

    const referencia =
      new Date(
        `${fechaReferencia}T12:00:00Z`
      );

    let edad =
      referencia.getUTCFullYear() -
      nacimiento.getUTCFullYear();

    const diferenciaMes =
      referencia.getUTCMonth() -
      nacimiento.getUTCMonth();

    if (
      diferenciaMes < 0 ||
      (
        diferenciaMes === 0 &&
        referencia.getUTCDate() <
          nacimiento.getUTCDate()
      )
    ) {
      edad--;
    }

    return edad;
  }

  let indiceCabeza =
    personas.findIndex(
      (persona) =>
        calcularEdad(
          persona.fnac,
          fecha
        ) >= 18
    );

  if (indiceCabeza < 0) {
    indiceCabeza = 0;
  }

  personas.forEach(
    (persona) =>
      persona.cabeza = false
  );

  personas[indiceCabeza].cabeza =
    true;

  return {
    ok: true,
    tipo,
    hostal,
    fecha,
    picnic,
    personas,
    from,
    subject
  };
};