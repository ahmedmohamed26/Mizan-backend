import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();
    const parserStatus = exception instanceof Error && 'status' in exception ? exception.status : undefined;
    const status = exception instanceof HttpException ? exception.getStatus() :
      parserStatus === 400 || parserStatus === 413 ? parserStatus : HttpStatus.INTERNAL_SERVER_ERROR;
    const codes: Record<number, string> = {
      400: 'VALIDATION_ERROR', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN',
      404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE',
      429: 'RATE_LIMITED', 503: 'SERVICE_UNAVAILABLE',
    };
    const code = codes[status] ?? 'INTERNAL_ERROR';
    if (status >= 500) {
      // Do not log request paths, query strings, bodies, headers or exceptions:
      // those may contain personal information, database credentials or tokens.
      this.logger.error(`${request.method} request failed (${code})`);
    }
    response.status(status).json({ error: { code, message: code } });
  }
}
