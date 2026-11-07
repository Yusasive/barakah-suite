import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';
/** Marks a route as open. Every other route requires a valid access token (deny by default). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
