require('dotenv').config();
const { getClient } = require('../config/db');

const TRAYECTORIA_PDF = [
  {
    categoria: 'Convención',
    titulo: 'II Convención Sudamericana de Paleoarte',
    resumen: 'Participación como organizadores, participantes y asistentes en el encuentro sudamericano de paleoarte en Sogamoso.',
    rol_participacion: 'Organizadores, participantes y asistentes',
    entidad_sede: 'UPTC Sede Seccional',
    ciudad_ubicacion: 'Sogamoso, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2022-11-15',
    fecha_fin: '2022-12-05',
  },
  {
    categoria: 'Exposición',
    titulo: 'Colombia, el país con más dinosaurios & Dinosaurs Among Us',
    resumen: 'Participación como invitados, colaboradores y talleristas en la exposición paleontológica en la Universidad de los Andes.',
    rol_participacion: 'Invitados, colaboradores y talleristas',
    entidad_sede: 'Universidad de los Andes',
    ciudad_ubicacion: 'Bogotá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2023-08-10',
    fecha_fin: null,
  },
  {
    categoria: 'Exposición',
    titulo: 'II Feria Minera y de la Construcción MINEXPOCO',
    resumen: 'Participación como expositores invitados acercando el patrimonio geológico y paleontológico a la comunidad.',
    rol_participacion: 'Invitados',
    entidad_sede: 'Plaza 6 de Septiembre',
    ciudad_ubicacion: 'Sogamoso, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2023-09-15',
    fecha_fin: null,
  },
  {
    categoria: 'Exposición',
    titulo: 'Vínculos de Identidad - La historia de la universidad narrada desde los museos',
    resumen: 'Exposición interinstitucional de museos universitarios en la sede central de la UPTC en Tunja.',
    rol_participacion: 'Invitados',
    entidad_sede: 'UPTC Sede Central',
    ciudad_ubicacion: 'Tunja, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2023-10-05',
    fecha_fin: null,
  },
  {
    categoria: 'Encuentro',
    titulo: 'VII Encuentro Interinstitucional de Semilleros de Investigación',
    resumen: 'Presentación de ponencias sobre divulgación científica y patrimonio geológico en Cúcuta.',
    rol_participacion: 'Ponentes',
    entidad_sede: 'Universidad Francisco de Paula Santander',
    ciudad_ubicacion: 'Cúcuta',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2023-10-12',
    fecha_fin: null,
  },
  {
    categoria: 'Congreso',
    titulo: 'II Congreso Colombiano de Paleontología',
    resumen: 'Participación con póster y asistencia en el congreso nacional de paleontología en la Universidad del Rosario.',
    rol_participacion: 'Póster y asistentes',
    entidad_sede: 'Universidad del Rosario',
    ciudad_ubicacion: 'Bogotá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2023-10-19',
    fecha_fin: '2023-10-20',
  },
  {
    categoria: 'Evento',
    titulo: 'VII Semana del Planeta Tierra: Reflexiones territoriales; una apuesta para la vida',
    resumen: 'Co-organización y ponencias en la jornada académica y divulgativa sobre territorio y geociencias en la UPTC Sogamoso.',
    rol_participacion: 'Co-organizadores y ponentes',
    entidad_sede: 'UPTC Sede Seccional',
    ciudad_ubicacion: 'Sogamoso, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2024-04-22',
    fecha_fin: null,
  },
  {
    categoria: 'Encuentro',
    titulo: 'II Encuentro Colombiano de Patrimonio Geológico',
    resumen: 'Ponencias sobre conservación, divulgación y apropiación social del patrimonio geológico en Boyacá.',
    rol_participacion: 'Ponentes',
    entidad_sede: 'Universidad del Área Andina',
    ciudad_ubicacion: 'Valledupar',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2024-05-15',
    fecha_fin: null,
  },
  {
    categoria: 'Jornada',
    titulo: 'V Jornada Internacional de Museología y Gestión de Museos',
    resumen: 'Ponencia virtual compartiendo la experiencia de mediación y gestión del MUIG y su semillero.',
    rol_participacion: 'Ponentes',
    entidad_sede: 'ASINPPAC',
    ciudad_ubicacion: 'Virtual',
    modalidad: 'VIRTUAL',
    fecha_inicio: '2024-08-08',
    fecha_fin: null,
  },
  {
    categoria: 'Seminario',
    titulo: 'XVI Semana Técnica de Geología, Ingeniería Geológica y Geociencias',
    resumen: 'Intercambio de conocimientos sobre geología, patrimonio y nuevas miradas para la investigación universitaria en la UIS.',
    rol_participacion: 'Ponentes y asistentes',
    entidad_sede: 'Universidad Industrial de Santander (UIS)',
    ciudad_ubicacion: 'Bucaramanga',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2024-08-18',
    fecha_fin: '2024-08-23',
  },
  {
    categoria: 'Exposición',
    titulo: 'Colombia, del Megalodón al Tiburón Linterna Enano',
    resumen: 'Participación como invitados, colaboradores y talleristas en la exposición de biodiversidad marina fósil.',
    rol_participacion: 'Invitados, colaboradores y talleristas',
    entidad_sede: 'Universidad de los Andes',
    ciudad_ubicacion: 'Bogotá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2024-09-12',
    fecha_fin: null,
  },
  {
    categoria: 'Seminario',
    titulo: 'III Seminario Patrimonio Geológico, Paleontológico, Antropológico y Exploración Astronómica del Macizo de Floresta',
    resumen: 'Ponencias y talleres de apropiación social del patrimonio en el municipio de Floresta, Boyacá.',
    rol_participacion: 'Invitados, ponentes y talleristas',
    entidad_sede: 'I.E. Héctor Julio Rangel Quintero',
    ciudad_ubicacion: 'Floresta, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2024-10-18',
    fecha_fin: null,
  },
  {
    categoria: 'Evento',
    titulo: 'VIII Semana del Planeta Tierra: Diálogos interculturales; un aporte a la biodiversidad',
    resumen: 'Co-organización, ponencias y talleres en la celebración anual de las ciencias de la Tierra en Sogamoso.',
    rol_participacion: 'Co-organizadores, asistentes y ponentes',
    entidad_sede: 'UPTC Sede Seccional',
    ciudad_ubicacion: 'Sogamoso, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2025-04-22',
    fecha_fin: null,
  },
  {
    categoria: 'Congreso',
    titulo: 'XX Congreso Colombiano de Geología',
    resumen: 'Participación como ponentes representando al MUIG y al semillero SIMUIG en Cali.',
    rol_participacion: 'Ponentes',
    entidad_sede: 'Hotel Spiwak',
    ciudad_ubicacion: 'Cali',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2025-08-12',
    fecha_fin: '2025-08-15',
  },
  {
    categoria: 'Simposio',
    titulo: '1er Simposio de Geología y Arte: Pinceladas de la Tierra',
    resumen: 'Espacio de encuentro entre paleoarte, ilustración científica y divulgación de las ciencias de la Tierra.',
    rol_participacion: 'Participantes',
    entidad_sede: 'Hotel Spiwak',
    ciudad_ubicacion: 'Cali',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2025-08-14',
    fecha_fin: null,
  },
  {
    categoria: 'Congreso',
    titulo: 'III Congreso Colombiano de Paleontología',
    resumen: 'Participación con ponencias, póster y asistencia en la Universidad Industrial de Santander.',
    rol_participacion: 'Asistentes, ponentes y póster',
    entidad_sede: 'Universidad Industrial de Santander (UIS)',
    ciudad_ubicacion: 'Bucaramanga',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2025-09-10',
    fecha_fin: '2025-09-12',
  },
  {
    categoria: 'Galería de arte',
    titulo: 'Galería y Concurso de Paleontología: Ecos del Pasado; Arte y Ciencia en Evolución',
    resumen: 'Exposición que conecta el paleoarte y las ciencias de la Tierra a través de obras elaboradas por el semillero.',
    rol_participacion: 'Participantes',
    entidad_sede: 'Universidad Industrial de Santander (UIS)',
    ciudad_ubicacion: 'Bucaramanga',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2025-09-12',
    fecha_fin: '2025-09-30',
  },
  {
    categoria: 'Evento',
    titulo: 'IX Semana del Planeta Tierra: Gobernanza territorial y Visión Colombia 2050',
    resumen: 'Co-organización y participación activa en la novena edición de la Semana del Planeta Tierra en la UPTC Sogamoso.',
    rol_participacion: 'Co-organizadores y asistentes',
    entidad_sede: 'UPTC Sede Seccional',
    ciudad_ubicacion: 'Sogamoso, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2026-04-22',
    fecha_fin: null,
  },
  {
    categoria: 'Simposio',
    titulo: 'IV Simposio Internacional de Innovación y Proyectos',
    resumen: 'Participación como ponentes e invitados compartiendo proyectos de divulgación y conservación 3D.',
    rol_participacion: 'Ponentes e invitados',
    entidad_sede: 'UNIMINUTO Sede Calle 80',
    ciudad_ubicacion: 'Bogotá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2026-09-15',
    fecha_fin: null,
  },
  {
    categoria: 'Seminario',
    titulo: 'IV Seminario de Patrimonio Paleontológico, Antropológico y Exploración Astronómica del Macizo de Floresta',
    resumen: 'Talleristas, invitados y co-organizadores del encuentro regional de patrimonio en Floresta.',
    rol_participacion: 'Talleristas, invitados y co-organizadores',
    entidad_sede: 'Macizo de Floresta',
    ciudad_ubicacion: 'Floresta, Boyacá',
    modalidad: 'PRESENCIAL',
    fecha_inicio: '2026-10-16',
    fecha_fin: null,
  },
  {
    categoria: 'Jornada',
    titulo: 'II Jornada Latinoamericana de Divulgación de la Paleontología',
    resumen: 'Participación virtual con redes latinoamericanas de divulgación paleontológica.',
    rol_participacion: 'Asistentes',
    entidad_sede: 'Bogotá, Virtual',
    ciudad_ubicacion: 'Virtual',
    modalidad: 'VIRTUAL',
    fecha_inicio: '2026-11-12',
    fecha_fin: null,
  },
];

async function seedInitialData() {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    const { rows: countRows } = await client.query('SELECT COUNT(*)::int AS total FROM trayectoria');
    if (countRows[0].total === 0) {
      const catRes = await client.query('SELECT id_categoria, nombre FROM categoria_trayectoria');
      const catMap = new Map(catRes.rows.map((c) => [c.nombre.toLowerCase(), c.id_categoria]));

      for (const item of TRAYECTORIA_PDF) {
        const idCat = catMap.get(item.categoria.toLowerCase()) || catMap.get('evento');
        await client.query(
          `INSERT INTO trayectoria (
             id_categoria, titulo, resumen, descripcion, rol_participacion,
             entidad_sede, ciudad_ubicacion, modalidad, fecha_inicio, fecha_fin, estado
           )
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'PUBLICADO')`,
          [
            idCat,
            item.titulo,
            item.resumen,
            item.resumen,
            item.rol_participacion,
            item.entidad_sede,
            item.ciudad_ubicacion,
            item.modalidad,
            item.fecha_inicio,
            item.fecha_fin,
          ]
        );
      }
      console.log(`Se cargaron ${TRAYECTORIA_PDF.length} actividades reales en trayectoria.`);
    } else {
      console.log('La tabla trayectoria ya contiene datos; se omite la carga inicial.');
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error en seed inicial:', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    process.exit();
  }
}

seedInitialData();
