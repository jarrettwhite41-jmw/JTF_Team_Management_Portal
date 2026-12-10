// Core Data Types
export interface Personnel {
  PersonnelID: number;
  FirstName: string;
  LastName: string;
  PrimaryEmail: string;
  PrimaryPhone: string;
  Instagram: string;
  Birthday: Date | string;
  EmergencyContactName?: string;
  EmergencyContactPhone?: string;
  IsActive?: boolean;
}

export type ProgramCategory = 'standard' | 'jtf_presents' | 'student_show';
export type WorkflowProfile = 'default' | 'jtf_presents';

export interface ShowInformation {
  ShowID: number;
  ShowDate: Date | string;
  ShowTime: string;
  ShowTypeID: number;
  DirectorID: number | null;
  GuestDirectorPersonnelID?: number | null;
  Venue: string;
  Status: 'Scheduled' | 'Canceled';
  CastSignupEnabled?: boolean;
  CastSignupDeadlineAt?: string | null;
  ProgramCategory?: ProgramCategory;
  WorkflowProfile?: WorkflowProfile;
  AttendanceEstimate?: number | null;
  Notes?: string | null;
  ClassOfferingID?: number | null;
  ClassOfferingName?: string | null;
}

export interface ClassOfferings {
  OfferingID: number;
  ClassLevelID: number;
  StartDate: Date | string;
  EndDate: Date | string;
  TeacherPersonnelID: number;
  VenueOrRoom: string;
  MaxStudents: number;
  Status: 'Open' | 'Full' | 'Completed';
}

export interface ShowPerformances {
  PerformanceID: number;
  ShowID: number;
  CastMemberID: number;
  PersonnelID?: number;
  Role: string;
}

export interface StudentEnrollments {
  EnrollmentID: number;
  OfferingID: number;
  StudentPersonnelID: number;
  EnrollmentDate: Date | string;
  Status: 'Active' | 'Dropped' | 'Completed';
}

// StudentInfo table - links Personnel to Student status
export interface StudentInfo {
  StudentID: number;
  PersonnelID: number;
  EnrollmentDate: Date | string;
  Status: 'Active' | 'Inactive' | 'Graduated';
  CurrentLevel?: number;
  Notes?: string;
}

// ClassLevelProgression table - tracks student progress through levels
export interface ClassLevelProgression {
  ProgressionID: number;
  StudentID: number;
  ClassLevelID: number;
  CompletionDate: Date | string;
  Status: 'In Progress' | 'Completed';
}

export interface CrewDuties {
  DutyID: number;
  ShowID: number;
  CrewMemberID: number;
  CrewDutyTypeID: number;
}

export interface Bartender {
  BartenderID: number;
  PersonnelID: number;
  Trained: boolean | string;
  Status: string;
  Active: boolean | string;
}

export interface BartenderWithDetails extends Bartender {
  FirstName: string;
  LastName: string;
  FullName?: string;
  PrimaryEmail: string;
  PrimaryPhone: string;
  Birthday?: string;
  ShiftCount?: number;
  LastShiftDate?: string;
  LastShowName?: string;
}

export interface AppSetting {
  setting_key: string;
  setting_value: string;
  description: string;
  updated_at: string;
}

export interface CrewAvailability {
  id: string;
  show_id: number;
  personnel_id: number;
  role: 'Tech' | 'House' | 'Box';
  status: 'available' | 'confirmed' | 'not_available';
  created_at: string;
  updated_at: string;
  personnel?: {
    first_name: string;
    last_name: string;
  };
}

export interface CrewShowAvailability {
  id: string;
  show_id: number;
  personnel_id: number;
  status: 'available' | 'not_available';
  availability_note: string | null;
  preferred_crew_duty: 'bartender' | null;
  created_at: string;
  updated_at: string;
  personnel?: {
    first_name: string;
    last_name: string;
  };
}

export interface PerformerSelectionAvailability {
  personnel_id: number;
  availability_status: 'available' | 'not_available' | 'alternate' | null;
  availability_note: string | null;
}

export interface BartenderSlot {
  id: string;
  show_id: number;
  personnel_id: number | null;
  is_locked: boolean;
  claimed_at: string | null;
  updated_at: string;
  personnel?: {
    first_name: string;
    last_name: string;
  };
}

export interface Inventory {
  ItemID: number;
  ItemName: string;
  Category: string;
  Quantity: number;
  Location: string;
  Notes: string;
}

// Lookup Tables
export interface ShowTypes {
  ShowTypeID: number;
  ShowTypeName: string;
}

export interface ClassLevels {
  ClassLevelID: number;
  LevelName: string;
  Description: string;
}

export interface CrewDutyTypes {
  CrewDutyTypeID: number;
  DutyName: string;
}

export interface MasterGame {
  GameID: number;
  GameName: string;
  Description?: string;
  HowToPlay?: string;
  SetupNotes?: string;
  PlayerCount?: string | number | null;
  Format?: string;
  Category?: string;
  DifficultyLevel?: number | null;
}

export interface MasterGameInput {
  GameName: string;
  Description?: string;
  HowToPlay?: string;
  SetupNotes?: string;
  PlayerCount?: string | number | null;
  Format?: string;
  Category?: string;
  DifficultyLevel?: number | null;
}

export interface ShowGame {
  GamesPlayedID?: number;
  ShowID: number;
  GameID?: number | null;
  GameName?: string;
  OrderInShow?: number | null;
  Notes?: string | null;
  CustomGameName?: string | null;
  GameVariationNotes?: string | null;
  FlagForMasterList?: boolean;
}

export interface Workshop {
  WorkshopID: number;
  Title: string;
  Description?: string;
  WorkshopDate: Date | string;
  StartTime?: string;
  EndTime?: string;
  RoomID?: number | null;
  Venue?: string;
  InstructorPersonnelID?: number | null;
  SpecialGuestID?: number | null;
  InstructorName?: string;
  Capacity?: number;
  RegistrationCount?: number;
  Status?: 'Upcoming' | 'Completed' | 'Canceled';
  Notes?: string;
}

export interface SpecialGuest {
  SpecialGuestID: number;
  FullName: string;
  PrimaryEmail?: string;
  PrimaryPhone?: string;
  Expertise?: string;
  Notes?: string;
  Active?: boolean;
}

export interface WorkshopRegistration {
  WorkshopRegistrationID: number;
  WorkshopID: number;
  PersonnelID: number;
  FullName?: string;
  FirstName?: string;
  LastName?: string;
  PrimaryEmail?: string;
  RegistrationDate?: Date | string;
  RegistrationStatus?: 'Registered' | 'Canceled' | 'Waitlist';
  CheckedIn?: boolean;
}

export interface ClassSessionSubstitute {
  SubstituteID?: number;
  OfferingID: number;
  SessionDate: string; // YYYY-MM-DD
  PersonnelID: number;
  TeacherID?: number | null;
  SubstituteName: string;
  Notes?: string;
  CreatedAt?: string;
}

// Corporate Gig Tracking (Internal Management Only)
export interface CorporateGigPerformer {
  PersonnelID: number;
  FullName: string;
  Role?: string; // e.g. "Performer", "Host", "Musician"
  PayoutAmount?: number;
  PayoutStatus?: 'Pending' | 'Paid' | 'Waived';
}

export interface CorporateGig {
  GigID: string | number;
  ClientName: string;
  GigTitle: string;
  GigDate: string; // YYYY-MM-DD
  GigTime?: string;
  Location: string; // Venue / Client Address
  LeadPersonnelID?: number | null;
  LeadName?: string;
  Status: 'Inquiry' | 'Confirmed' | 'Completed' | 'Cancelled';
  TotalClientFee?: number;
  PerformerPayRate?: number;
  Performers: CorporateGigPerformer[];
  Notes?: string;
  CreatedAt?: string;
  UpdatedAt?: string;
}

// Extended Types for UI
export interface PersonnelWithDetails extends Personnel {
  isStudent?: boolean;
  isCastMember?: boolean;
  isCrewMember?: boolean;
  isTeacher?: boolean;
  isDirector?: boolean;
}

export interface CastMemberWithDetails extends ShowPerformances {
  // Person details - matches Personnel sheet structure
  FullName?: string;
  FirstName: string;
  Lastname: string;  // Note: "Lastname" to match Personnel sheet column name
  LastName?: string;
  PrimaryEmail: string;
  PrimaryPhone: string;
  PersonnelID?: number;
  Birthday?: string;
  // Cast-specific fields from cast_member_info
  YearJoined?: number;
  OutOfTown?: number;
  LimitedInactive?: number;
  ImageURL?: string;
  // Show & relationship details
  LastShowDate?: string;
  ShowCount?: number;
  CrewDutyCount?: number;
  LastCrewDate?: string;
  DirectedCount?: number;
  LastDirectedDate?: string;
  DaysSinceCrewOrDirecting?: number | null;
  EligibilityStatus?: string;
  MilestoneBadge?: string | null;
  TopCoStars?: Array<{ personnelId: number; name: string; count: number }>;
  TopDirectors?: Array<{ name: string; count: number }>;
  Status: string;
}

export interface CrewMemberWithDetails extends CrewDuties {
  // Person details - matches Personnel sheet structure
  FullName?: string;
  FirstName: string;
  Lastname: string;   // matches Personnel sheet column
  LastName?: string;  // alias used in UI components
  PrimaryEmail: string;
  PrimaryPhone: string;
  PersonnelID?: number;
  Birthday?: string;
  // Show details
  ShowName?: string;
  ShowDate?: string;
  LastShowDate?: string;
  // Duty details
  DutyName?: string;
  Status: string;
}

export interface ShowWithDetails extends ShowInformation {
  DirectorName?: string;
  ShowTypeName?: string;
  ProgramCategory?: ProgramCategory;
  WorkflowProfile?: WorkflowProfile;
  CastMembers?: PersonnelWithDetails[];
  CrewMembers?: PersonnelWithDetails[];
  CastCount?: number;
  CrewCount?: number;
}

export type JtfPresentsRequestStatus = 'pending' | 'approved' | 'rejected' | 'needs_changes' | 'cancelled';

export interface JtfPresentsOpenDate {
  SlotDate: string;
  IsOpen: boolean;
  Note?: string | null;
  OpenedByPersonnelID?: number | null;
  OpenedAt?: string | null;
  ClosedAt?: string | null;
}

export interface JtfPresentsRequest {
  RequestID: string;
  RequestedByPersonnelID: number;
  RequestedShowName: string;
  RequestedShowDate: string;
  RequestedShowDetails: string;
  RequestedPerformers?: string | null;
  RequestedPerformerPersonnelIDs?: number[] | null;
  RequestedTech?: string | null;
  RequestedCrewNotes?: string | null;
  RequestStatus: JtfPresentsRequestStatus;
  ApprovedShowID?: number | null;
  ApprovedByPersonnelID?: number | null;
  ApprovedAt?: string | null;
  RejectedByPersonnelID?: number | null;
  RejectedAt?: string | null;
  RejectionNote?: string | null;
  CreatedAt: string;
  UpdatedAt: string;
}

export interface ClassWithDetails extends ClassOfferings {
  TeacherName?: string;
  LevelName?: string;
  EnrolledStudents?: PersonnelWithDetails[];
  CurrentEnrollment?: number;
}

// Student Types - Extended views for UI
export interface StudentWithDetails extends Personnel {
  StudentID?: number;
  EnrollmentDate?: Date | string;
  StudentStatus?: 'Active' | 'Inactive' | 'Graduated';
  CurrentLevel?: number;
  CurrentLevelName?: string;
  ClassesCompleted?: number;
  ActiveEnrollments?: number;
  WelcomePackageSigned?: boolean;
  WelcomePackageSignedAt?: string | null;
}

export interface EnrollmentWithDetails extends StudentEnrollments {
  ClassName?: string;
  ClassLevel?: string;
  ClassLevelName?: string;
  Teacher?: string;
  TeacherName?: string;
  StartDate?: Date | string;
  EndDate?: Date | string;
  VenueOrRoom?: string;
}

export interface ProgressionWithDetails extends ClassLevelProgression {
  LevelName?: string;
  Description?: string;
}

export interface StudentProfileData {
  // Basic info from Personnel table
  PersonnelID: number;
  FirstName: string;
  LastName: string;
  PrimaryEmail: string;
  PrimaryPhone: string;
  Instagram: string;
  Birthday: Date | string;
  // Student-specific info from StudentInfo table
  StudentID: number;
  EnrollmentDate: Date | string;
  StudentStatus: 'Active' | 'Inactive' | 'Graduated';
  CurrentLevel?: number;
  WelcomePackageSigned?: boolean;
  WelcomePackageSignedAt?: string | null;
  // Aggregated data
  Enrollments: EnrollmentWithDetails[];
  Progression: ProgressionWithDetails[];
}

// UI State Types
export interface ClassEnrollmentEntry {
  OfferingID: number;
  LevelName: string;
  Status: string;
  MaxStudents: number;
  EnrolledCount: number;
}

export interface NextShowInfo {
  ShowDate: Date | string;
  ShowTime: string;
  Venue: string;
}

export interface DashboardStats {
  totalPersonnel: number;
  // Students
  activeStudents: number;
  totalStudents: number;
  studentsActive: number;
  studentsInactive: number;
  studentsGraduated: number;
  // Shows
  scheduledShows: number;
  canceledShows: number;
  totalShows: number;
  nextShow: NextShowInfo | null;
  // Classes
  activeClasses: number;
  upcomingClasses: number;
  inProgressClasses: number;
  completedClasses: number;
  cancelledClasses: number;
  totalClasses: number;
  // Enrollments
  totalEnrollments: number;
  classEnrollmentData: ClassEnrollmentEntry[];
  // Workshops
  totalWorkshops: number;
  upcomingWorkshops: number;
  inProgressWorkshops: number;
  completedWorkshops: number;
  cancelledWorkshops: number;
  totalWorkshopRegistrations: number;
  nextWorkshop: Workshop | null;
  // Roles
  totalCastMembers: number;
  totalCrewMembers: number;
  totalBartenders: number;
  activeBartenders: number;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  type: 'show' | 'class';
  details: ShowWithDetails | ClassWithDetails;
}

// Modal Types
export type ModalMode = 'view' | 'edit' | 'create';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  mode: ModalMode;
}

// API Response Types
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface PersonnelDeletionDependencies {
  canDelete: boolean;
  totalReferences: number;
  references: {
    castMember: number;
    studentProfile: number;
    teacherRole: number;
    directorRole: number;
    showPerformances: number;
    crewDuties: number;
    bartenderAssignments: number;
    workshopRegistrations: number;
    studentEnrollments: number;
  };
}

// Navigation Types
export type PageType =
  | 'dashboard'
  | 'games'
  | 'personnel'
  | 'personnel-management'
  | 'cast'
  | 'crew'
  | 'bartenders'
  | 'classes'
  | 'class-management'
  | 'shows'
  | 'show-management'
  | 'ticketing'
  | 'workshops'
  | 'special-guests'
  | 'teacher-management'
  | 'director-management'
  | 'portal-access'
  | 'account-recovery'
  | 'data-import'
  | 'inventory'
  | 'scheduling'
  | 'student-directory'
  | 'student-profile'
  | 'skills-management'
  | 'season-planner'
  | 'crm-operations'
  | 'corporate-gigs'
  | 'business-metrics'
  | 'settings';

export interface NavigationItem {
  id: PageType;
  label: string;
  icon: string;
}

export interface PortalNavigationContext {
  crmTab?:
    | 'student_leads'
    | 'rentals'
    | 'outreach_leads'
    | 'scheduling'
    | 'refunds'
    | 'credits'
    | 'makeups'
    | 'welcome_packages'
    | 'contact_inquiries'
    | 'communications';
  directorFilter?: string;
  castMemberFilter?: string;
  showSearch?: string;
  castSearch?: string;
  castPersonnelId?: number;
  crewSearch?: string;
  crewShowName?: string;
  gameId?: number;
  gameSearch?: string;
  metricsTab?: 'teaching' | 'overview' | 'stage_analytics';
}

export type TicketingPlatform = 'eventbrite' | 'ticketweb' | 'square' | 'box_office';

export interface TicketingIntegration {
  IntegrationID: number;
  Platform: TicketingPlatform;
  ApiKey?: string;
  ApiSecret?: string;
  OrganizationId?: string;
  VenueId?: string;
  SiteId?: string;
  StoreUrl?: string;
  LocationId?: string;
  ApplicationId?: string;
  IsActive: boolean;
  LastSyncedAt?: string | null;
  SyncStatus: 'idle' | 'syncing' | 'success' | 'error';
  SyncError?: string | null;
  Settings?: Record<string, any>;
}

export interface ShowTicketing {
  TicketLinkId: number;
  ShowID: number;
  Platform: TicketingPlatform;
  ExternalEventId?: string;
  ExternalEventUrl?: string;
  TotalCapacity: number;
  SoldCount: number;
  HeldCount: number;
  GrossRevenue: number;
  Currency: string;
  TicketStatus: 'open' | 'paused' | 'sold_out' | 'closed';
  DoorWalkupCount: number;
  DoorWalkupRevenue: number;
  CheckedInCount: number;
  LastSyncedAt?: string | null;
}

export interface ShowTicketTier {
  TierId: number;
  ShowID: number;
  Platform: TicketingPlatform;
  TierName: string;
  Price: number;
  Capacity: number;
  SoldCount: number;
  IsAvailable: boolean;
}

export interface ShowTicketingSummary {
  ShowID: number;
  ShowDate: string;
  ShowTime: string;
  ShowTypeName: string;
  Venue: string;
  Status: string;
  TotalCapacity: number;
  TotalSold: number;
  TotalHeld: number;
  TotalGrossRevenue: number;
  TicketWebSold: number;
  TicketWebRevenue: number;
  TicketWebEventUrl?: string;
  EventbriteSold: number;
  EventbriteRevenue: number;
  EventbritePreviousSales?: { sold: number; revenue: number };
  EventbriteEventUrl?: string;
  SquareSold: number;
  SquareRevenue: number;
  SquareEventUrl?: string;
  DoorWalkupCount: number;
  DoorWalkupRevenue: number;
  CheckedInCount: number;
  RemainingCapacity: number | null;
  SalesReviewReasons?: string[];
  TicketStatus: 'open' | 'paused' | 'sold_out' | 'closed';
  PlatformsLinked: TicketingPlatform[];
  AutoBalanceEnabled?: boolean;
}

export interface TicketingOverviewStats {
  totalGrossRevenue: number;
  totalTicketsSold: number;
  totalCapacity: number;
  overallFillRate: number;
  ticketWebRevenue: number;
  ticketWebSold: number;
  eventbriteRevenue: number;
  eventbriteSold: number;
  squareRevenue: number;
  squareSold: number;
  doorRevenue: number;
  doorSold: number;
  upcomingShowsCount: number;
  soldOutShowsCount: number;
}

export type PortalName = 'team' | 'instructor' | 'director' | 'cast' | 'student' | 'crew';

export type PortalAccessRole = 'admin' | 'manager' | 'director' | 'teacher' | 'cast' | 'student' | 'crew';

export interface PortalUserAccess {
  AccessID: string;
  AuthUserID?: string | null;
  PersonnelID?: number | null;
  LoginEmail: string;
  PortalName: PortalName;
  PortalRole: PortalAccessRole;
  IsActive: boolean;
  CreatedAt?: string;
  UpdatedAt?: string;
  FirstName?: string;
  LastName?: string;
}

export interface PortalCredentialProvisionInput {
  loginEmail: string;
  portalName: PortalName;
  portalRole?: PortalAccessRole;
  temporaryPassword?: string;
  useDefaultPassword?: boolean;
  onlyIfMissingUser?: boolean;
  sendResetEmail?: boolean;
  personnelId?: number | null;
}

export interface PortalCredentialProvisionResult {
  userId: string;
  createdNewUser: boolean;
  portalAccessLinked: boolean;
  resetEmailSent: boolean;
  portalName: PortalName;
  loginEmail: string;
  usedDefaultPassword?: boolean;
}
