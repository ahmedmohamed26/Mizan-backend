import { Controller, Get, Header } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Controller('.well-known')
export class AssociationController {
  constructor(private readonly config: ConfigService) {}
  @Get('assetlinks.json') @Header('Cache-Control', 'public, max-age=300')
  android() {
    const fingerprints = this.config.get<string>('PASSKEY_ANDROID_CERTIFICATES', '').split(',').filter(Boolean);
    if (!fingerprints.length) return [];
    return [{ relation: ['delegate_permission/common.get_login_creds'], target: {
      namespace: 'android_app', package_name: 'app.mizan.mizan',
      sha256_cert_fingerprints: fingerprints,
    } }];
  }
}
