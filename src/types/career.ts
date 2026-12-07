export type NavSection =
  | 'dashboard'
  | 'resume'
  | 'find-jobs'
  | 'job-matches'
  | 'resume-optimizer'
  | 'applications'
  | 'email-intelligence'
  | 'interview-prep'
  | 'reminders'
  | 'analytics'
  | 'settings';

export type ApplicationStatus =
  | 'DISCOVERED'
  | 'SHORTLISTED'
  | 'RESUME_GENERATED'
  | 'READY_TO_APPLY'
  | 'APPLIED'
  | 'APPLICATION_RECEIVED'
  | 'ASSESSMENT'
  | 'INTERVIEW_SCHEDULED'
  | 'INTERVIEW_COMPLETED'
  | 'SELECTED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'NO_RESPONSE';

export const APPLICATION_STATUSES: ApplicationStatus[] = [
  'DISCOVERED',
  'SHORTLISTED',
  'RESUME_GENERATED',
  'READY_TO_APPLY',
  'APPLIED',
  'APPLICATION_RECEIVED',
  'ASSESSMENT',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_COMPLETED',
  'SELECTED',
  'REJECTED',
  'WITHDRAWN',
  'NO_RESPONSE',
];

export type EmailCategory =
  | 'Application Confirmation'
  | 'Application Received'
  | 'Assessment Invitation'
  | 'Interview Invitation'
  | 'Interview Scheduled'
  | 'Interview Rescheduled'
  | 'Rejection'
  | 'Shortlisting'
  | 'Offer Letter'
  | 'Additional Information Required'
  | 'Other Recruitment Communication';

export const EMAIL_CATEGORIES: EmailCategory[] = [
  'Application Confirmation',
  'Application Received',
  'Assessment Invitation',
  'Interview Invitation',
  'Interview Scheduled',
  'Interview Rescheduled',
  'Rejection',
  'Shortlisting',
  'Offer Letter',
  'Additional Information Required',
  'Other Recruitment Communication',
];

export type JobPlatform = 'LinkedIn' | 'Naukri' | 'Indeed' | 'Company Career Page' | 'Other';

export interface ReminderIntervals {
  noAcknowledgementDays: number;
  followUpDays: number;
  assessmentAlertHours: number;
  interviewAlertHours: number;
}

export interface UserDoc {
  id: string;
  userId: string;
  email: string;
  displayName: string;
  photoURL?: string;
  theme: 'light' | 'dark';
  gmailConnected: boolean;
  gmailEmail?: string;
  lastGmailSyncAt?: string;
  reminderIntervals: ReminderIntervals;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CandidateProfile {
  id: string;
  userId: string;
  fullName: string;
  email?: string;
  phone?: string;
  location?: string;
  headline?: string;
  summary?: string;
  linkedinUrl?: string;
  portfolioUrl?: string;
  preferredJobTitles: string[];
  preferredLocations: string[];
  workModes: string[];
  experienceLevel?: string;
  expectedSalary?: string;
  preferredIndustries: string[];
  skills?: string[];
  onboardingCompleted: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkExperienceItem {
  company: string;
  role: string;
  location: string;
  startDate: string;
  endDate: string;
  bullets: string[];
}

export interface ProjectItem {
  name: string;
  description: string;
  technologies: string[];
  link?: string;
  highlights: string[];
}

export interface EducationItem {
  institution: string;
  degree: string;
  field: string;
  startDate: string;
  endDate: string;
  gpa?: string;
}

export interface CertificationItem {
  name: string;
  issuer: string;
  date: string;
}

export interface PublicationItem {
  title: string;
  venue: string;
  date: string;
  url?: string;
}

export interface StructuredResume {
  personalInfo: {
    fullName: string;
    email: string;
    phone: string;
    location: string;
    linkedinUrl: string;
    portfolioUrl: string;
    headline: string;
  };
  summary: string;
  workExperience: WorkExperienceItem[];
  technicalSkills: string[];
  projects: ProjectItem[];
  education: EducationItem[];
  certifications: CertificationItem[];
  achievements: string[];
  publicationsAndPatents: PublicationItem[];
}

export interface MasterResumeDoc {
  id: string;
  userId: string;
  title: string;
  fileName: string;
  fileType: 'pdf' | 'docx' | 'txt';
  isMaster: boolean;
  rawText: string;
  structuredData: StructuredResume;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ResumeModification {
  section: string;
  before: string;
  after: string;
  reason: string;
}

export interface ResumeVersionDoc {
  id: string;
  userId: string;
  masterResumeId: string;
  applicationId?: string;
  company: string;
  jobTitle: string;
  jobUrl?: string;
  versionNumber: number;
  compatibilityScore: number;
  matchedKeywords: string[];
  missingSkills: string[];
  relevantExperience?: string[];
  modifications: ResumeModification[];
  optimizedResume: StructuredResume;
  approvedByUser: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CoverLetterDoc {
  id: string;
  userId: string;
  masterResumeId: string;
  resumeVersionId?: string;
  applicationId?: string;
  company: string;
  jobTitle: string;
  content: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JobSourceDoc {
  id: string;
  userId: string;
  name: string;
  platform: JobPlatform;
  url: string;
  notes?: string;
  lastCheckedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DiscoveredJobDoc {
  id: string;
  userId: string;
  sourceId?: string;
  title: string;
  company: string;
  location: string;
  workMode?: string;
  employmentType?: string;
  experienceRequired?: string;
  salaryRange?: string;
  description: string;
  requiredSkills: string[];
  preferredSkills?: string[];
  applicationUrl: string;
  postedDate?: string;
  platform?: string;
  dedupeHash: string;
  isShortlisted: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JobMatchDoc {
  id: string;
  userId: string;
  jobId: string;
  masterResumeId: string;
  overallScore: number;
  skillScore?: number;
  experienceScore?: number;
  qualificationScore?: number;
  locationScore?: number;
  matchedSkills: string[];
  missingSkills: string[];
  explanation: string;
  recommendations?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FormResponseItem {
  question: string;
  answer: string;
}

export interface ApplicationDoc {
  id: string;
  userId: string;
  jobId?: string;
  company: string;
  jobTitle: string;
  location: string;
  platform?: string;
  matchScore: number;
  resumeVersionId?: string;
  resumeVersionLabel?: string;
  coverLetterId?: string;
  applicationUrl?: string;
  applicationDate?: string;
  status: ApplicationStatus;
  formResponses?: FormResponseItem[];
  lastEmailReceivedAt?: string;
  lastEmailSubject?: string;
  applicationReference?: string;
  dedupeKey: string;
  notes?: string;
  userApprovedSubmission: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ApplicationHistoryDoc {
  id: string;
  userId: string;
  applicationId: string;
  previousStatus: string;
  newStatus: ApplicationStatus;
  source: 'MANUAL' | 'GMAIL_AI' | 'SYSTEM';
  note: string;
  emailId?: string;
  createdAt?: unknown;
}

export interface RecruitmentEmailDoc {
  id: string;
  userId: string;
  gmailMessageId: string;
  threadId?: string;
  sender: string;
  subject: string;
  receivedAt: string;
  snippet?: string;
  bodyPreview?: string;
  category: EmailCategory;
  extractedCompany: string;
  extractedJobTitle?: string;
  applicationReference?: string;
  detectedStatus?: string;
  interviewDate?: string;
  importantInstructions?: string;
  matchedApplicationId?: string;
  matchConfidence: number;
  needsManualConfirmation: boolean;
  userConfirmed: boolean;
  statusSynced: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InterviewDoc {
  id: string;
  userId: string;
  applicationId: string;
  company: string;
  jobTitle: string;
  interviewType?: string;
  scheduledAt: string;
  locationOrLink?: string;
  status: 'SCHEDULED' | 'RESCHEDULED' | 'COMPLETED' | 'CANCELLED';
  notes?: string;
  emailId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ReminderType =
  | 'NO_ACKNOWLEDGEMENT'
  | 'UPCOMING_INTERVIEW'
  | 'PENDING_ASSESSMENT'
  | 'FOLLOW_UP'
  | 'RECRUITER_ACTION';

export interface ReminderDoc {
  id: string;
  userId: string;
  applicationId?: string;
  type: ReminderType;
  title: string;
  description?: string;
  dueAt: string;
  status: 'PENDING' | 'COMPLETED' | 'DISMISSED';
  draftFollowUpText?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InterviewQuestionItem {
  question: string;
  focusArea: string;
  suggestedAnswer: string;
}

export interface MockInterviewEntry {
  question: string;
  userAnswer: string;
  feedback: string;
  strengths: string[];
  improvements: string[];
  score: number;
  createdAt: string;
}

export interface InterviewPreparationDoc {
  id: string;
  userId: string;
  applicationId: string;
  company: string;
  jobTitle: string;
  technicalQuestions: InterviewQuestionItem[];
  hrQuestions: InterviewQuestionItem[];
  jdQuestions: InterviewQuestionItem[];
  resumeQuestions: InterviewQuestionItem[];
  preparationTopics?: string[];
  companyNotes: string;
  mockSessions: MockInterviewEntry[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuditLogDoc {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt?: unknown;
}
