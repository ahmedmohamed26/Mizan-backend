import { FoodScanModule } from './modules/products/food-scan';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { validateEnvironment } from './config/environment';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './modules/health/health.controller';
import { AuthModule } from './modules/auth/auth.module';
import { HomeModule } from './modules/home/home.module';
import { PreferencesModule } from './modules/preferences/preferences.module';
import { FamilyModule } from './modules/family/family.module';
import { ProductsModule } from './modules/products/products.module';
import { HouseholdModule } from './modules/household/household.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { ShoppingModule } from './modules/shopping/shopping.module';
import { ContributionsModule } from './modules/contributions/contributions.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'], validate: validateEnvironment }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    DatabaseModule,
    AuthModule,
    HomeModule,
    PreferencesModule,
    FamilyModule,
    ProductsModule,
    FoodScanModule,
    HouseholdModule,
    DiscoveryModule,
    ShoppingModule,
    ContributionsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
