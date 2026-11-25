import { Global, Module } from '@nestjs/common';
import { BlobStorage } from '../files/blob-storage.js';
import { MalwareScanner } from '../files/malware-scanner.js';
import { AttachmentsController } from './attachments.controller.js';
import { AttachmentsService } from './attachments.service.js';

@Global()
@Module({
  controllers: [AttachmentsController],
  providers: [BlobStorage, MalwareScanner, AttachmentsService],
  exports: [BlobStorage, MalwareScanner, AttachmentsService],
})
export class AttachmentsModule {}
