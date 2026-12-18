/**
 * SRS v2.1 reference data: school profile, document types, HPC templates and competency
 * frameworks, master data, library copies.
 *
 * IMPORTANT: the competency wording below is a working placeholder organised by the CBSE
 * domains named in the SRS. The academic coordinator must replace it with the approved
 * CBSE HPC text (SRS HPC-T-01 / tickets PA-04, PA-05) before any card is published.
 */
import type { Tx } from "../db";
import * as T from "../schema";

const FS_DOMAINS: [string, string[]][] = [
  ["Physical development", ["Gross motor skills", "Fine motor skills", "Healthy habits"]],
  ["Socio-emotional and ethical development", ["Expresses feelings", "Cooperates with others"]],
  ["Cognitive development", ["Sorting and patterns", "Number sense"]],
  ["Language and literacy", ["Listens and speaks", "Early reading and writing"]],
  ["Aesthetic and cultural development", ["Creative expression", "Music and movement"]],
  ["Positive learning habits", ["Curiosity and persistence", "Follows routines"]],
];
const PS_AREAS = ["Language R1", "Language R2", "Mathematics", "The World Around Us", "Arts Education", "Physical Education"];

export async function seedSrs(tx: Tx, sid: string, books: { id: string; copies: number }[]) {
  await tx.insert(T.schoolProfile).values({ schoolId: sid });
  await tx.insert(T.documentTypes).values([
    { code: "ID_CARD", name: "ID card", schoolId: sid },
    { code: "BONAFIDE", name: "Bonafide certificate", schoolId: sid },
    { code: "ATTENDANCE_75", name: "75% attendance certificate", schoolId: sid },
    { code: "CHARACTER", name: "Character certificate", schoolId: sid },
    { code: "TC", name: "Transfer / leaving certificate", schoolId: sid, feeHold: true, needsHead: true },
  ]);
  const levels = {
    BEGINNER: { en: "Beginner", mr: "सुरुवात" },
    PROGRESSING: { en: "Progressing", mr: "प्रगतीपथावर" },
    PROFICIENT: { en: "Proficient", mr: "प्रवीण" },
  };
  await tx.insert(T.hpcTemplates).values([
    { id: "tpl-fs-1", schoolId: sid, stage: "FOUNDATIONAL", version: 1, periods: ["Term 1", "Term 2"], levels, publicationEnabled: true },
    { id: "tpl-ps-1", schoolId: sid, stage: "PREPARATORY", version: 1, periods: ["Term 1", "Term 2"], levels, publicationEnabled: true },
    { id: "tpl-ms-1", schoolId: sid, stage: "MIDDLE", version: 1, periods: ["Term 1", "Term 2"], levels, publicationEnabled: false },
    { id: "tpl-ss-1", schoolId: sid, stage: "SECONDARY", version: 1, periods: ["Term 1", "Term 2"], levels, publicationEnabled: false },
  ]);
  let n = 0;
  const comps: (typeof T.hpcCompetencies.$inferInsert)[] = [];
  FS_DOMAINS.forEach(([domain, items], d) => items.forEach((text, i) => {
    n++;
    comps.push({ id: `cmp-fs-${n}`, schoolId: sid, stage: "FOUNDATIONAL", domain, code: `C-${d + 1}.${i + 1}`, text, position: n });
  }));
  PS_AREAS.forEach((area, i) => comps.push({ id: `cmp-ps-${i + 1}`, schoolId: sid, stage: "PREPARATORY", domain: area, code: `C-${i + 1}.1`, text: `${area}: core competency`, position: i + 1 }));
  await tx.insert(T.hpcCompetencies).values(comps);
  await tx.insert(T.masterDataValues).values(["General", "OBC", "SC", "ST", "EWS"].map((v) => ({ id: `md-cat-${v}`, schoolId: sid, type: "category", value: v })));
  const copies = books.flatMap((b) => Array.from({ length: b.copies }, (_, i) => {
    const k = String(i + 1).padStart(3, "0");
    return { id: `${b.id}-c${i + 1}`, schoolId: sid, bookId: b.id, accessionNo: `ACC-${b.id}-${k}`, qrCode: `QR-${b.id}-${k}` };
  }));
  if (copies.length) await tx.insert(T.bookCopies).values(copies);
}
