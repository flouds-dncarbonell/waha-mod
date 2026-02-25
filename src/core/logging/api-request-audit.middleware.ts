import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { WhatsappConfigService } from '@waha/config.service';
import { NextFunction, Request, Response } from 'express';

type RequestHeaders = Record<string, string | string[] | undefined>;

@Injectable()
export class ApiRequestAuditMiddleware implements NestMiddleware {
  private readonly logger: Logger;
  private readonly filePath: string;
  private readonly maxPayloadChars: number;
  private readonly enabled: boolean;
  private initPromise: Promise<void> | null;

  constructor(private readonly config: WhatsappConfigService) {
    this.logger = new Logger(ApiRequestAuditMiddleware.name);
    this.filePath = this.config.apiAuditLogFilePath;
    this.maxPayloadChars = this.config.apiAuditPayloadMaxChars;
    this.enabled = this.config.apiAuditLogEnabled;
    this.initPromise = null;
  }

  use(req: Request, res: Response, next: NextFunction) {
    void res;
    if (this.enabled) {
      void this.writeEntry(req);
    }
    next();
  }

  private getHeader(headers: RequestHeaders, name: string): string | undefined {
    const value = headers[name];
    if (Array.isArray(value)) {
      return value[0];
    }
    return value;
  }

  private getRequestIp(req: Request, headers: RequestHeaders): string | undefined {
    const forwardedFor = this.getHeader(headers, 'x-forwarded-for');
    if (forwardedFor) {
      return forwardedFor.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress;
  }

  private sanitizePayload(payload: unknown): unknown {
    if (payload === undefined) {
      return undefined;
    }
    const json = this.safeStringify(payload);
    if (json === undefined) {
      return '[unserializable payload]';
    }
    if (json.length <= this.maxPayloadChars) {
      return JSON.parse(json);
    }
    return {
      truncated: true,
      originalLength: json.length,
      preview: json.slice(0, this.maxPayloadChars),
    };
  }

  private safeStringify(payload: unknown): string | undefined {
    try {
      return JSON.stringify(payload, (_key, value: unknown) => {
        if (typeof value === 'bigint') {
          return value.toString();
        }
        if (Buffer.isBuffer(value)) {
          return `[buffer:${value.length} bytes]`;
        }
        return value;
      });
    } catch {
      return undefined;
    }
  }

  private async ensureDirectory() {
    if (!this.initPromise) {
      const dir = path.dirname(this.filePath);
      this.initPromise = fs.mkdir(dir, { recursive: true });
    }
    await this.initPromise;
  }

  private async writeEntry(req: Request) {
    const headers = req.headers as RequestHeaders;
    const entry = {
      timestamp: new Date().toISOString(),
      method: req.method,
      url: req.originalUrl || req.url,
      query: req.query,
      params: req.params,
      payload: this.sanitizePayload(req.body),
      source: {
        ip: this.getRequestIp(req, headers),
        origin: this.getHeader(headers, 'origin'),
        referer: this.getHeader(headers, 'referer'),
        userAgent: this.getHeader(headers, 'user-agent'),
        forwardedFor: this.getHeader(headers, 'x-forwarded-for'),
      },
    };
    const line = `${JSON.stringify(entry)}\n`;
    try {
      await this.ensureDirectory();
      await fs.appendFile(this.filePath, line, 'utf8');
    } catch (error) {
      this.logger.error(`Failed to write API audit entry: ${error}`);
    }
  }
}
