import { type DynamicModule, Global, Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import type { AppConfig } from "./config";
import { AuditService } from "./common/audit.service";
import { AuthGuard } from "./common/auth.guard";
import { CountersService } from "./common/counters.service";
import { ApiExceptionFilter } from "./common/errors";
import { ForgetOnWrite, FreshService } from "./common/fresh.service";
import { LookupsService } from "./common/lookups.service";
import { ScopeService } from "./common/scope.service";
import { DB, type Db } from "./database/db";
import { AcademicsController } from "./modules/academics/academics.controller";
import { AttendanceController } from "./modules/attendance/attendance.controller";
import { AuthController } from "./modules/auth/auth.controller";
import { APP_CONFIG, AuthService } from "./modules/auth/auth.service";
import { EngagementController } from "./modules/engagement/engagement.controller";
import { ExamsController } from "./modules/exams/exams.controller";
import { FeesController } from "./modules/fees/fees.controller";
import { FeeRemindersService } from "./modules/fees/fee-reminders.service";
import { FinanceController } from "./modules/finance/finance.controller";
import { RecordsController } from "./modules/students/records.controller";
import { HomeworkController } from "./modules/homework/homework.controller";
import { OperationsController } from "./modules/operations/operations.controller";
import { StaffController } from "./modules/staff/staff.controller";
import { StudentsController } from "./modules/students/students.controller";
import { StudentsService } from "./modules/students/students.service";
import { TimetableController } from "./modules/timetable/timetable.controller";
import { DocumentsController } from "./modules/documents/documents.controller";
import { HpcController } from "./modules/hpc/hpc.controller";
import { LibraryController } from "./modules/library/library.controller";
import { SettingsController } from "./modules/settings/settings.controller";
import { UsersController } from "./modules/users/users.controller";
import { AiAlertsService } from "./modules/ai/ai-alerts.service";
import { AiDataService } from "./modules/ai/ai-data.service";
import { AiController } from "./modules/ai/ai.controller";
import { AiInsightController } from "./modules/ai/ai-insight.controller";
import { AiOfficeController } from "./modules/ai/ai-office.controller";
import { AiService } from "./modules/ai/ai.service";
import { AiTeacherController } from "./modules/ai/ai-teacher.controller";

/** One modular-monolith module; the database handle and config are injected so tests can supply their own. */
@Global()
@Module({})
export class AppModule {
  static register(db: Db, config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        AuthController, AcademicsController, StudentsController, StaffController, AttendanceController, FeesController, FinanceController, RecordsController,
        ExamsController, TimetableController, HomeworkController, EngagementController, OperationsController, UsersController,
        HpcController, DocumentsController, LibraryController, SettingsController,
        AiController, AiTeacherController, AiOfficeController, AiInsightController,
      ],
      providers: [
        { provide: DB, useValue: db },
        { provide: APP_CONFIG, useValue: config },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        { provide: APP_INTERCEPTOR, useClass: ForgetOnWrite },
        FreshService, AuthService, AuditService, ScopeService, LookupsService, CountersService, StudentsService, FeeRemindersService,
        AiService, AiDataService, AiAlertsService,
      ],
    };
  }
}
