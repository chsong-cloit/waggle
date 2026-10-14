import { Module } from '@nestjs/common'
import { FileStoreService } from './file-store.service.js'
import { AttachmentStoreService } from './attachment-store.service.js'

/**
 * 파일 보관소 모듈 — 첨부의 **내용**이 놓이는 곳 하나.
 *
 * 저장 방식은 여기 안에서만 안다. 밖에서는 「해시를 주면 내용이 나온다」만 보이고,
 * 그래서 나중에 볼륨을 오브젝트 스토어로 바꿔도 부르는 쪽이 바뀌지 않는다.
 */
@Module({
  providers: [FileStoreService, AttachmentStoreService],
  exports: [FileStoreService, AttachmentStoreService],
})
export class StorageModule {}
