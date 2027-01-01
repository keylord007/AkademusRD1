import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  buildAcademicSubjectRow,
  buildTechModuleData,
  getStudentAttendancePct,
} from './gradeMath';
import {
  AttendanceRecord,
  DEFAULT_SCHOOL_EMBLEM_URL,
  GradeEntry,
  SchoolSettings,
  Student,
  Subject,
  formatShortDate,
  isTechnicalSubject,
} from '../types';

async function loadImageAsDataUrl(src: string): Promise<string | null> {
  if (!src) return null;
  if (src.startsWith('data:image/')) return src;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const max = 220;
        const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function getLogoFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'JPEG';
}

export async function generateStudentReportCardPDF(params: {
  school: SchoolSettings;
  student: Student;
  levelName: string;
  gradeName: string;
  sectionName: string;
  subjects: Subject[];
  gradeEntries: GradeEntry[];
  attendanceRecords: AttendanceRecord[];
}): Promise<void> {
  const {
    school,
    student,
    levelName,
    gradeName,
    sectionName,
    subjects,
    gradeEntries,
    attendanceRecords,
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const passing = Number(school.passingScore) || 70;

  // Institutional header band
  doc.setFillColor(15, 41, 66); // #0F2942
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(15, 118, 110); // #0F766E accent bar
  doc.rect(0, 34, pageWidth, 2, 'F');

  const logoSrc = school.logoDataUrl || DEFAULT_SCHOOL_EMBLEM_URL;
  const logoData = await loadImageAsDataUrl(logoSrc);
  if (logoData) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(margin, 5, 24, 24, 2, 2, 'F');
      doc.addImage(logoData, getLogoFormat(logoData), margin + 1.5, 6.5, 21, 21);
    } catch {
      // Skip if image codec rejected
    }
  }

  const textX = logoData ? margin + 30 : margin;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(school.name || 'Centro Educativo Eduflow', textX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  const subParts = [
    school.code ? `Código: ${school.code}` : '',
    school.academicYear ? `Año escolar ${school.academicYear}` : '',
    school.schoolPhone ? `Tel: ${school.schoolPhone}` : '',
  ].filter(Boolean);
  if (subParts.length) {
    doc.text(subParts.join('  ·  '), textX, 19);
  }
  if (school.address) {
    doc.text(school.address, textX, 24.5, { maxWidth: pageWidth - textX - margin });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(153, 246, 228);
  doc.text('BOLETÍN OFICIAL DE CALIFICACIONES', pageWidth - margin, 29.5, { align: 'right' });

  // Student identity box
  let y = 43;
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 24, 2, 2, 'FD');

  doc.setTextColor(15, 41, 66);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(student.fullName, margin + 4, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Matrícula: ${student.code}`, margin + 4, y + 13);
  doc.text(`Nivel / Grado / Sección: ${levelName} · ${gradeName} · ${sectionName}`, margin + 4, y + 18.5);

  doc.text(`Tutor: ${student.tutorName || 'Sin asignar'}`, pageWidth - margin - 4, y + 13, { align: 'right' });
  doc.text(`Emitido: ${new Date().toLocaleDateString('es-ES')}`, pageWidth - margin - 4, y + 18.5, { align: 'right' });

  y += 30;

  // Split Academic (P1..P4 + RPn + CF) vs Technical (RAEs + Logrado/En proceso) tables
  const subjectAverages: number[] = [];
  const academicSubjects = subjects.filter((s) => !isTechnicalSubject(s));
  const technicalSubjects = subjects.filter((s) => isTechnicalSubject(s));

  const studentAttPct = getStudentAttendancePct(student.id, attendanceRecords);

  // Academic subjects table (PC1..PC4, CF, CCF, CEF, CE, Estado)
  const acadHead = [[
    'Asignatura Académica',
    'PC1',
    'PC2',
    'PC3',
    'PC4',
    'C.F.',
    'C.C.F.',
    'C.E.F.',
    'C.E.',
    'Estado',
  ]];

  const academicRows = academicSubjects.map((subj) =>
    buildAcademicSubjectRow(student, subj, gradeEntries, studentAttPct, passing)
  );

  const acadBody = academicRows.map((row) => {
    if (row.hasAllPeriods) subjectAverages.push(row.cf);
    return [
      row.subject.name,
      row.competencies[0]?.hasAllPeriods ? String(row.competencies[0].avg) : '—',
      row.competencies[1]?.hasAllPeriods ? String(row.competencies[1].avg) : '—',
      row.competencies[2]?.hasAllPeriods ? String(row.competencies[2].avg) : '—',
      row.competencies[3]?.hasAllPeriods ? String(row.competencies[3].avg) : '—',
      row.hasAllPeriods ? String(row.cf) : '',
      row.cc !== null ? String(row.cc) : '—',
      row.ce !== null ? String(row.ce) : '—',
      row.exEspecial !== null ? String(row.exEspecial) : '—',
      row.status,
    ];
  });

  autoTable(doc, {
    startY: y,
    head: acadHead,
    body: acadBody.length ? acadBody : [['Sin asignaturas académicas', '—', '—', '—', '—', '—', '—', '—', '—', '—']],
    margin: { left: margin, right: margin },
    styles: {
      fontSize: 7.5,
      cellPadding: 2.3,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 41, 66],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
    },
    columnStyles: {
      0: { halign: 'left', cellWidth: 52 },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index > 0) {
        data.cell.styles.halign = 'center';
      }
      if (data.section === 'body' && data.column.index === acadHead[0].length - 1) {
        const val = String(data.cell.raw || '');
        if (val === 'Aprobado') {
          data.cell.styles.textColor = [21, 128, 61];
          data.cell.styles.fontStyle = 'bold';
        } else if (val === 'Reprobado' || val === 'Reprobado (RI)') {
          data.cell.styles.textColor = [185, 28, 28];
          data.cell.styles.fontStyle = 'bold';
        } else if (val !== 'En curso') {
          data.cell.styles.textColor = [180, 83, 9];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
  });
  // @ts-expect-error jspdf-autotable attaches lastAutoTable
  y = (doc.lastAutoTable?.finalY ?? y + 30) + 6;

  // Technical Modules Table (RAEs + Estado del Módulo)
  if (technicalSubjects.length > 0) {
    const techBody: string[][] = [];
    technicalSubjects.forEach((mod) => {
      const mData = buildTechModuleData(student, mod, gradeEntries, studentAttPct);
      if (!mData.raes.some((r) => r.valorObtenido > 0)) return;
      const raText = mData.raes
        .map((r) => `${r.code}${r.description ? ` (${r.description})` : ''}: ${r.valorObtenido}/${r.maxScore} pts — ${r.estadoRae}`)
        .join('\n');
      techBody.push([
        `${mod.code ? `${mod.code} · ` : ''}${mod.name}`,
        raText,
        `${mData.raesLogrados}/${mData.totalRaes}`,
        mData.status,
      ]);
    });

    if (techBody.length > 0) {
      autoTable(doc, {
        startY: y,
        head: [['Módulo Técnico (MF)', 'Resultados de Aprendizaje (RAE — máx. de 3 op.)', 'Logrados', 'Estado']],
        body: techBody,
        margin: { left: margin, right: margin },
        styles: {
          fontSize: 7.5,
          cellPadding: 2.5,
          textColor: [30, 41, 59],
          lineColor: [226, 232, 240],
          lineWidth: 0.2,
        },
        headStyles: {
          fillColor: [15, 118, 110],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
        },
        columnStyles: {
          0: { cellWidth: 50, fontStyle: 'bold' },
          2: { cellWidth: 14, halign: 'center', fontStyle: 'bold' },
          3: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
        },
        didParseCell: (data) => {
          if (data.section === 'body' && data.column.index === 3) {
            const val = String(data.cell.raw || '');
            data.cell.styles.textColor = val === 'Aprobado' ? [21, 128, 61] : [180, 83, 9];
          }
        },
      });
      // @ts-expect-error jspdf-autotable attaches lastAutoTable
      y = (doc.lastAutoTable?.finalY ?? y + 25) + 6;
    }
  }
  y += 2;

  // Detailed P1–P4 and RP1–RP4 matrix per subject and competency (no truncation)
  const gradedAcademicRows = academicRows.filter((r) => r.hasAnyGrade);
  if (gradedAcademicRows.length > 0) {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 41, 66);
    doc.text('Detalle de notas por período (P1–P4 y RP) por competencia', margin, y);
    y += 3;

    const detailBody: Array<{ isHeader?: boolean; cells: string[]; rawValues?: Array<number | null> }> = [];
    gradedAcademicRows.forEach((row) => {
      detailBody.push({
        isHeader: true,
        cells: [
          `${row.subject.name}${row.hasAllPeriods ? `  ·  C.F.: ${row.cf}` : ''}`,
          '', '', '', '', '', '', '', '', '',
        ],
      });
      row.competencies.forEach((comp, idx) => {
        detailBody.push({
          cells: [
            `C${idx + 1}. ${comp.name}`,
            comp.p1 !== null ? String(comp.p1) : '—',
            comp.rp1 !== null ? String(comp.rp1) : '—',
            comp.p2 !== null ? String(comp.p2) : '—',
            comp.rp2 !== null ? String(comp.rp2) : '—',
            comp.p3 !== null ? String(comp.p3) : '—',
            comp.rp3 !== null ? String(comp.rp3) : '—',
            comp.p4 !== null ? String(comp.p4) : '—',
            comp.rp4 !== null ? String(comp.rp4) : '—',
            comp.hasAllPeriods ? String(comp.avg) : '—',
          ],
          rawValues: [null, comp.p1, comp.rp1, comp.p2, comp.rp2, comp.p3, comp.rp3, comp.p4, comp.rp4, comp.hasAllPeriods ? comp.avg : null],
        });
      });
    });

    autoTable(doc, {
      startY: y,
      head: [['Asignatura / Competencia', 'P1', 'RP1', 'P2', 'RP2', 'P3', 'RP3', 'P4', 'RP4', 'Prom.']],
      body: detailBody.map((item) =>
        item.isHeader
          ? [{ content: item.cells[0], colSpan: 10, styles: { fillColor: [241, 245, 249], textColor: [15, 41, 66], fontStyle: 'bold', halign: 'left' as const } }]
          : item.cells
      ),
      margin: { left: margin, right: margin },
      styles: {
        fontSize: 7,
        cellPadding: 1.9,
        textColor: [51, 65, 85],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [15, 118, 110],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        halign: 'center',
      },
      columnStyles: {
        0: { halign: 'left', cellWidth: 66 },
        1: { halign: 'center' },
        2: { halign: 'center' },
        3: { halign: 'center' },
        4: { halign: 'center' },
        5: { halign: 'center' },
        6: { halign: 'center' },
        7: { halign: 'center' },
        8: { halign: 'center' },
        9: { halign: 'center', fontStyle: 'bold' },
      },
      didParseCell: (data) => {
        if (data.section !== 'body') return;
        const meta = detailBody[data.row.index];
        if (!meta || meta.isHeader || !meta.rawValues) return;
        const colIdx = data.column.index;
        const val = meta.rawValues[colIdx];
        if (colIdx === 1 || colIdx === 3 || colIdx === 5 || colIdx === 7) {
          if (val !== null && val < passing) {
            data.cell.styles.textColor = [185, 28, 28];
            data.cell.styles.fillColor = [254, 242, 242];
            data.cell.styles.fontStyle = 'bold';
          }
        } else if (colIdx === 2 || colIdx === 4 || colIdx === 6 || colIdx === 8) {
          if (val !== null) {
            data.cell.styles.fontStyle = 'bold';
            if (val >= passing) {
              data.cell.styles.textColor = [21, 128, 61];
              data.cell.styles.fillColor = [236, 253, 245];
            } else {
              data.cell.styles.textColor = [185, 28, 28];
              data.cell.styles.fillColor = [254, 242, 242];
            }
          } else {
            data.cell.styles.fillColor = [255, 251, 235];
          }
        } else if (colIdx === 9) {
          if (val !== null && val < passing) {
            data.cell.styles.textColor = [185, 28, 28];
          } else if (val !== null) {
            data.cell.styles.textColor = [15, 118, 110];
          }
        }
      },
    });
    // @ts-expect-error jspdf-autotable attaches lastAutoTable
    y = (doc.lastAutoTable?.finalY ?? y + 20) + 8;
  }

  // Summary strip: General Average + Attendance KPI
  const studentAtt = attendanceRecords.filter((a) => a.studentId === student.id);
  const pCount = studentAtt.filter((a) => a.status === 'P').length;
  const aCount = studentAtt.filter((a) => a.status === 'A').length;
  const tCount = studentAtt.filter((a) => a.status === 'T').length;
  const jCount = studentAtt.filter((a) => a.status === 'J').length;
  const totalAtt = studentAtt.length;
  const attRate = totalAtt > 0 ? Math.round(((pCount + tCount + jCount) / totalAtt) * 1000) / 10 : null;
  const generalAvg = subjectAverages.length
    ? Math.round((subjectAverages.reduce((a, b) => a + b, 0) / subjectAverages.length) * 10) / 10
    : null;

  if (y > 232) {
    doc.addPage();
    y = 20;
  }

  autoTable(doc, {
    startY: y,
    head: [['Promedio General', 'Asistencia %', 'Presentes', 'Ausentes', 'Tardanzas', 'Excusas']],
    body: [
      [
        generalAvg !== null ? `${generalAvg.toFixed(1)} / 100` : '—',
        attRate !== null ? `${attRate.toFixed(1)}%` : '—',
        String(pCount),
        String(aCount),
        String(tCount),
        String(jCount),
      ],
    ],
    margin: { left: margin, right: margin },
    styles: { fontSize: 9, cellPadding: 3.5, halign: 'center', fontStyle: 'bold', textColor: [15, 41, 66] },
    headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontSize: 8, fontStyle: 'bold' },
  });

  // Signatures
  const pageHeight = doc.internal.pageSize.getHeight();
  const sigY = Math.max(y + 42, pageHeight - 30);
  doc.setDrawColor(148, 163, 184);
  doc.line(margin + 10, sigY, margin + 75, sigY);
  doc.line(pageWidth - margin - 75, sigY, pageWidth - margin - 10, sigY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(school.principalName || 'Dirección del Centro', margin + 42.5, sigY + 5, { align: 'center' });
  doc.text('Firma y sello', margin + 42.5, sigY + 9, { align: 'center' });
  doc.text('Firma del Tutor / Responsable', pageWidth - margin - 42.5, sigY + 5, { align: 'center' });
  doc.text(student.tutorName || '', pageWidth - margin - 42.5, sigY + 9, { align: 'center' });

  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Nota mínima aprobatoria: ${passing} pts · Documento generado por ${school.name || 'Eduflow'}`,
    pageWidth / 2,
    pageHeight - 8,
    { align: 'center' }
  );

  const safeName = student.fullName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
  doc.save(`Boletin_${safeName}_${school.academicYear || '2026'}.pdf`);
}

export async function generateAttendanceReportPDF(params: {
  school: SchoolSettings;
  sectionLabel: string;
  students: Student[];
  records: AttendanceRecord[];
  dateLabel: string;
}): Promise<void> {
  const { school, sectionLabel, students, records, dateLabel } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;

  doc.setFillColor(15, 41, 66);
  doc.rect(0, 0, pageWidth, 30, 'F');
  doc.setFillColor(15, 118, 110);
  doc.rect(0, 30, pageWidth, 2, 'F');

  const logoData = await loadImageAsDataUrl(school.logoDataUrl || DEFAULT_SCHOOL_EMBLEM_URL);
  if (logoData) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(margin, 4, 22, 22, 2, 2, 'F');
      doc.addImage(logoData, getLogoFormat(logoData), margin + 1.5, 5.5, 19, 19);
    } catch {
      // skip
    }
  }

  const textX = logoData ? margin + 27 : margin;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(school.name || 'Centro Educativo Eduflow', textX, 13);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(226, 232, 240);
  doc.text(`REPORTE DE ASISTENCIA · ${sectionLabel}`, textX, 20);
  doc.text(`Período: ${dateLabel} · Emitido ${formatShortDate(new Date().toISOString().slice(0, 10))}`, textX, 25);

  const rows = students.map((st) => {
    const mine = records.filter((r) => r.studentId === st.id);
    const p = mine.filter((r) => r.status === 'P').length;
    const a = mine.filter((r) => r.status === 'A').length;
    const t = mine.filter((r) => r.status === 'T').length;
    const j = mine.filter((r) => r.status === 'J').length;
    const total = mine.length;
    const rate = total > 0 ? `${(((p + t + j) / total) * 100).toFixed(1)}%` : '—';
    return [st.code, st.fullName, String(p), String(a), String(t), String(j), String(total), rate];
  });

  autoTable(doc, {
    startY: 38,
    head: [['Matrícula', 'Estudiante', 'P', 'A', 'T', 'E', 'Días', 'Asist. %']],
    body: rows.length ? rows : [['—', 'Sin estudiantes en esta selección', '0', '0', '0', '0', '0', '—']],
    margin: { left: margin, right: margin },
    styles: { fontSize: 8.5, cellPadding: 3, textColor: [30, 41, 59] },
    headStyles: { fillColor: [15, 41, 66], textColor: [255, 255, 255], halign: 'center' },
    columnStyles: {
      0: { cellWidth: 24 },
      1: { cellWidth: 66 },
      2: { halign: 'center' },
      3: { halign: 'center' },
      4: { halign: 'center' },
      5: { halign: 'center' },
      6: { halign: 'center' },
      7: { halign: 'center', fontStyle: 'bold' },
    },
  });

  doc.save(`Reporte_Asistencia_${sectionLabel.replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`);
}

export async function generateCustomReportPDF(params: {
  school: SchoolSettings;
  title: string;
  subtitle: string;
  filterSummary: string;
  kpis: Array<{ label: string; value: string }>;
  headers: string[];
  rows: string[][];
  fileName: string;
  landscape?: boolean;
}): Promise<void> {
  const {
    school,
    title,
    subtitle,
    filterSummary,
    kpis,
    headers,
    rows,
    fileName,
    landscape = false,
  } = params;

  const doc = new jsPDF({
    orientation: landscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 13;

  // Institutional header band
  doc.setFillColor(15, 41, 66);
  doc.rect(0, 0, pageWidth, 30, 'F');
  doc.setFillColor(15, 118, 110);
  doc.rect(0, 30, pageWidth, 2, 'F');

  const logoData = await loadImageAsDataUrl(school.logoDataUrl || DEFAULT_SCHOOL_EMBLEM_URL);
  if (logoData) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(margin, 4, 22, 22, 2, 2, 'F');
      doc.addImage(logoData, getLogoFormat(logoData), margin + 1.5, 5.5, 19, 19);
    } catch {
      // Skip if image codec rejected
    }
  }

  const textX = logoData ? margin + 27 : margin;
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(school.name || 'Centro Educativo Eduflow', textX, 12);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(153, 246, 228);
  doc.text(title.toUpperCase(), textX, 19);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(226, 232, 240);
  doc.text(`${subtitle} · Emitido: ${new Date().toLocaleDateString('es-ES')}`, textX, 24.5);

  let y = 37;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(filterSummary, margin, y, { maxWidth: pageWidth - margin * 2 });
  y += 5;

  if (kpis.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [kpis.map((k) => k.label)],
      body: [kpis.map((k) => k.value)],
      margin: { left: margin, right: margin },
      styles: {
        fontSize: 9,
        cellPadding: 3,
        halign: 'center',
        fontStyle: 'bold',
        textColor: [15, 41, 66],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
      },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [71, 85, 105],
        fontSize: 7.5,
        fontStyle: 'bold',
      },
    });
    // @ts-expect-error jspdf-autotable attaches lastAutoTable
    y = (doc.lastAutoTable?.finalY ?? y + 14) + 5;
  }

  autoTable(doc, {
    startY: y,
    head: [headers],
    body: rows.length > 0 ? rows : [headers.map((_, i) => (i === 0 ? 'Sin registros para los filtros seleccionados' : '—'))],
    margin: { left: margin, right: margin, bottom: 14 },
    styles: {
      fontSize: landscape ? 7.5 : 8,
      cellPadding: 2.5,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 41, 66],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `${school.name || 'Eduflow'} · Página ${p} de ${totalPages}`,
      pageWidth / 2,
      pageHeight - 6,
      { align: 'center' }
    );
  }

  const safeFile = fileName.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
  doc.save(`${safeFile}.pdf`);
}

export async function compressLogoFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const max = 220;
        const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1));
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('No se pudo procesar la imagen.'));
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/png', 0.85);
        if (dataUrl.length > 175000) {
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        } else {
          resolve(dataUrl);
        }
      };
      img.onerror = () => reject(new Error('El archivo no es una imagen válida.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
}
