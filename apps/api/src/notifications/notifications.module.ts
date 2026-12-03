import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { FreeRemindersJob } from './free-reminders.job';
import { CronController } from './cron.controller';
import { HoldsJob } from './holds.job';

@Module({ controllers: [NotificationsController, CronController], providers: [FreeRemindersJob, HoldsJob] })
export class NotificationsModule {}
