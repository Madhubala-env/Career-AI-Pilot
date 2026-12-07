import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType } from 'docx';
import type { ApplicationDoc, StructuredResume } from '../types/career';
import { buildApplicationsCsv, getLocalDateYmd } from './applicationUtils';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function buildResumePdfDocument(resume: StructuredResume): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  let y = 48;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 44) {
      doc.addPage();
      y = 48;
    }
  };

  const addSectionTitle = (title: string) => {
    ensureSpace(32);
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(title.toUpperCase(), margin, y);
    y += 4;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.75);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
  };

  const addWrappedText = (text: string, fontSize = 9.5, isBold = false, indent = 0) => {
    if (!text.trim()) return;
    doc.setFont('helvetica', isBold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(30, 41, 59);
    const lines = doc.splitTextToSize(text, maxWidth - indent) as string[];
    for (const line of lines) {
      ensureSpace(fontSize + 5);
      doc.text(line, margin + indent, y);
      y += fontSize + 4;
    }
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(resume.personalInfo.fullName || 'Candidate Resume', margin, y);
  y += 18;

  if (resume.personalInfo.headline) {
    addWrappedText(resume.personalInfo.headline, 10.5, false);
  }

  const contactParts = [
    resume.personalInfo.email,
    resume.personalInfo.phone,
    resume.personalInfo.location,
    resume.personalInfo.linkedinUrl,
    resume.personalInfo.portfolioUrl,
  ].filter(Boolean);
  if (contactParts.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    const contactLines = doc.splitTextToSize(contactParts.join('  |  '), maxWidth) as string[];
    for (const line of contactLines) {
      doc.text(line, margin, y);
      y += 12;
    }
  }

  if (resume.summary) {
    addSectionTitle('Professional Summary');
    addWrappedText(resume.summary, 9.5);
  }

  if (resume.technicalSkills.length > 0) {
    addSectionTitle('Technical Skills');
    addWrappedText(resume.technicalSkills.join(', '), 9.5);
  }

  if (resume.workExperience.length > 0) {
    addSectionTitle('Work Experience');
    for (const exp of resume.workExperience) {
      ensureSpace(36);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(`${exp.role} — ${exp.company}`, margin, y);
      const dateStr = [exp.startDate, exp.endDate].filter(Boolean).join(' – ');
      if (dateStr) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.8);
        doc.setTextColor(71, 85, 105);
        doc.text(dateStr, pageWidth - margin, y, { align: 'right' });
      }
      y += 13;
      if (exp.location) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(exp.location, margin, y);
        y += 12;
      }
      for (const bullet of exp.bullets) {
        addWrappedText(`•  ${bullet}`, 9.2, false, 8);
      }
      y += 4;
    }
  }

  if (resume.projects.length > 0) {
    addSectionTitle('Key Projects');
    for (const proj of resume.projects) {
      ensureSpace(28);
      const tech = proj.technologies.length ? ` (${proj.technologies.join(', ')})` : '';
      addWrappedText(`${proj.name}${tech}`, 9.8, true);
      if (proj.description) addWrappedText(proj.description, 9.2, false, 4);
      for (const h of proj.highlights) {
        addWrappedText(`•  ${h}`, 9.0, false, 8);
      }
      y += 3;
    }
  }

  if (resume.education.length > 0) {
    addSectionTitle('Education');
    for (const edu of resume.education) {
      const degree = [edu.degree, edu.field].filter(Boolean).join(' in ');
      const dates = [edu.startDate, edu.endDate].filter(Boolean).join(' – ');
      addWrappedText(`${edu.institution}${degree ? ` — ${degree}` : ''}${dates ? ` (${dates})` : ''}`, 9.5, true);
    }
  }

  if (resume.certifications.length > 0) {
    addSectionTitle('Certifications');
    for (const cert of resume.certifications) {
      addWrappedText(`•  ${cert.name}${cert.issuer ? ` — ${cert.issuer}` : ''}${cert.date ? ` (${cert.date})` : ''}`, 9.2);
    }
  }

  if (resume.achievements.length > 0) {
    addSectionTitle('Achievements');
    for (const ach of resume.achievements) {
      addWrappedText(`•  ${ach}`, 9.2);
    }
  }

  if (resume.publicationsAndPatents.length > 0) {
    addSectionTitle('Publications & Patents');
    for (const pub of resume.publicationsAndPatents) {
      addWrappedText(`•  ${pub.title}${pub.venue ? ` — ${pub.venue}` : ''}${pub.date ? ` (${pub.date})` : ''}`, 9.2);
    }
  }

  return doc;
}

export function exportResumeToPdf(resume: StructuredResume, fileBaseName: string): void {
  const doc = buildResumePdfDocument(resume);
  const safeName = fileBaseName.replace(/[^a-zA-Z0-9_-]+/g, '_');
  doc.save(`${safeName}.pdf`);
}

export function buildResumeDocxDocument(resume: StructuredResume): Document {
  const children: Paragraph[] = [];

  children.push(
    new Paragraph({
      alignment: AlignmentType.LEFT,
      children: [
        new TextRun({
          text: resume.personalInfo.fullName || 'Candidate Resume',
          bold: true,
          size: 32,
        }),
      ],
      spacing: { after: 80 },
    })
  );

  if (resume.personalInfo.headline) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: resume.personalInfo.headline, size: 22, color: '334155' })],
        spacing: { after: 60 },
      })
    );
  }

  const contact = [
    resume.personalInfo.email,
    resume.personalInfo.phone,
    resume.personalInfo.location,
    resume.personalInfo.linkedinUrl,
    resume.personalInfo.portfolioUrl,
  ].filter(Boolean);
  if (contact.length > 0) {
    children.push(
      new Paragraph({
        children: [new TextRun({ text: contact.join('  |  '), size: 19, color: '475569' })],
        spacing: { after: 180 },
      })
    );
  }

  const pushHeading = (title: string) => {
    children.push(
      new Paragraph({
        text: title.toUpperCase(),
        heading: HeadingLevel.HEADING_2,
        spacing: { before: 180, after: 80 },
      })
    );
  };

  if (resume.summary) {
    pushHeading('Professional Summary');
    children.push(new Paragraph({ children: [new TextRun({ text: resume.summary, size: 21 })], spacing: { after: 120 } }));
  }

  if (resume.technicalSkills.length > 0) {
    pushHeading('Technical Skills');
    children.push(
      new Paragraph({
        children: [new TextRun({ text: resume.technicalSkills.join(', '), size: 21 })],
        spacing: { after: 120 },
      })
    );
  }

  if (resume.workExperience.length > 0) {
    pushHeading('Work Experience');
    for (const exp of resume.workExperience) {
      const dates = [exp.startDate, exp.endDate].filter(Boolean).join(' – ');
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${exp.role} — ${exp.company}`, bold: true, size: 22 }),
            new TextRun({ text: dates ? `  (${dates})` : '', size: 20, color: '475569' }),
          ],
          spacing: { before: 100, after: 40 },
        })
      );
      for (const b of exp.bullets) {
        children.push(
          new Paragraph({
            text: b,
            bullet: { level: 0 },
            spacing: { after: 40 },
          })
        );
      }
    }
  }

  if (resume.projects.length > 0) {
    pushHeading('Projects');
    for (const proj of resume.projects) {
      const tech = proj.technologies.length ? ` (${proj.technologies.join(', ')})` : '';
      children.push(
        new Paragraph({
          children: [new TextRun({ text: `${proj.name}${tech}`, bold: true, size: 21 })],
          spacing: { before: 80, after: 40 },
        })
      );
      if (proj.description) {
        children.push(new Paragraph({ children: [new TextRun({ text: proj.description, size: 20 })], spacing: { after: 40 } }));
      }
      for (const h of proj.highlights) {
        children.push(new Paragraph({ text: h, bullet: { level: 0 }, spacing: { after: 30 } }));
      }
    }
  }

  if (resume.education.length > 0) {
    pushHeading('Education');
    for (const edu of resume.education) {
      const degree = [edu.degree, edu.field].filter(Boolean).join(' in ');
      const dates = [edu.startDate, edu.endDate].filter(Boolean).join(' – ');
      children.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `${edu.institution}${degree ? ` — ${degree}` : ''}${dates ? ` (${dates})` : ''}`,
              size: 21,
            }),
          ],
          spacing: { after: 50 },
        })
      );
    }
  }

  if (resume.certifications.length > 0) {
    pushHeading('Certifications');
    for (const cert of resume.certifications) {
      children.push(
        new Paragraph({
          text: `${cert.name}${cert.issuer ? ` — ${cert.issuer}` : ''}${cert.date ? ` (${cert.date})` : ''}`,
          bullet: { level: 0 },
        })
      );
    }
  }

  if (resume.achievements.length > 0) {
    pushHeading('Achievements');
    for (const ach of resume.achievements) {
      children.push(new Paragraph({ text: ach, bullet: { level: 0 } }));
    }
  }

  if (resume.publicationsAndPatents.length > 0) {
    pushHeading('Publications & Patents');
    for (const pub of resume.publicationsAndPatents) {
      children.push(
        new Paragraph({
          text: `${pub.title}${pub.venue ? ` — ${pub.venue}` : ''}${pub.date ? ` (${pub.date})` : ''}`,
          bullet: { level: 0 },
        })
      );
    }
  }

  return new Document({
    sections: [{ children }],
  });
}

export async function exportResumeToDocx(resume: StructuredResume, fileBaseName: string): Promise<void> {
  const doc = buildResumeDocxDocument(resume);
  const blob = await Packer.toBlob(doc);
  const safeName = fileBaseName.replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(blob, `${safeName}.docx`);
}

export function exportApplicationsToCsv(applications: ApplicationDoc[]): void {
  const csv = buildApplicationsCsv(applications);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `careerpilot_applications_${getLocalDateYmd()}.csv`);
}
