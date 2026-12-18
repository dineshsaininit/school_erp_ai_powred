/**
 * A student's details in the order of the school's Leaving Certificate (its General Register entry).
 * The student page, the edit form and the printed certificate all follow this one list, so the office finds the same
 * information in the same place everywhere. `print` is the wording on the school's own printed form: do not reword it.
 */
export const RECORD = {
  gr: { label: "General Register number", print: "GENERAL REGISTER NUMBER" },
  saral: { label: "Student ID number", print: "STUDENT ID NUMBER" },
  aadhaar: { label: "Aadhaar number", print: "AADHAR ID NUMBER" },
  pen: { label: "PEN number", print: "PEN NUMBER" },
  name: { label: "Name of student in full", print: "NAME OF STUDENT IN FULL" },
  mother: { label: "Mother's name", print: "MOTHER'S NAME" },
  nationality: { label: "Nationality", print: "NATIONALITY" },
  tongue: { label: "Mother tongue", print: "MOTHER TONGUE" },
  caste: { label: "Caste & category", print: "CASTE & CATEGORY" },
  dob: { label: "Date of birth", print: "DATE OF BIRTH ( IN FIGURES )" },
  birthplace: { label: "Place of birth", print: "PLACE OF BIRTH" },
  lastSchool: { label: "Last school attended", print: "LAST SCHOOL ATTENDED" },
  admittedIn: { label: "Standard in which admitted", print: "STANDARD IN WHICH ADMITTED" },
  admittedOn: { label: "Date of admission", print: "DATE OF ADMISSION" },
  studying: { label: "Standard in which studying", print: "STANDARD IN WHICH STUDYING" },
} as const;
export type RecordKey = keyof typeof RECORD;
export const RECORD_ORDER = Object.keys(RECORD) as RecordKey[];
