import { createReadStream } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Query,
  StreamableFile,
  UsePipes,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { WhatsappConfigService } from '@waha/config.service';
import { WAHAValidationPipe } from '@waha/nestjs/pipes/WAHAValidationPipe';
import { ApiEventsLogQuery } from '@waha/structures/server.dto';

async function readLastLines(filepath: string, lines: number): Promise<string[]> {
  try {
    const content = await fs.readFile(filepath, 'utf8');
    if (!content) {
      return [];
    }
    return content.split('\n').filter(Boolean).slice(-lines);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}

function getDashboardLogsPageHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>WAHA Dashboard - API Events Logs</title>
    <style>
      :root {
        color-scheme: light;
        --bg: #f4f7f9;
        --card: #ffffff;
        --text: #202830;
        --muted: #5f6b76;
        --accent: #1b7f5f;
        --accent-2: #13634a;
        --border: #d7e0e7;
        --mono-bg: #0f172a;
        --mono-text: #dbeafe;
      }
      body {
        margin: 0;
        font-family: "Segoe UI", Tahoma, Geneva, Verdana, sans-serif;
        background: radial-gradient(circle at top, #ffffff 0, var(--bg) 58%);
        color: var(--text);
      }
      .wrap {
        max-width: 1100px;
        margin: 24px auto;
        padding: 0 16px;
      }
      .card {
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 16px;
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.06);
      }
      h1 {
        margin: 0 0 8px;
        font-size: 24px;
      }
      .muted {
        color: var(--muted);
        margin-bottom: 16px;
      }
      .controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
        margin-bottom: 12px;
      }
      input[type="number"] {
        width: 110px;
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid var(--border);
        font-size: 14px;
      }
      button, a.btn {
        border: none;
        text-decoration: none;
        background: var(--accent);
        color: #fff;
        padding: 9px 12px;
        border-radius: 8px;
        font-size: 14px;
        cursor: pointer;
        display: inline-block;
      }
      button:hover, a.btn:hover {
        background: var(--accent-2);
      }
      pre {
        background: var(--mono-bg);
        color: var(--mono-text);
        border-radius: 10px;
        padding: 12px;
        margin: 0;
        min-height: 420px;
        max-height: 70vh;
        overflow: auto;
        white-space: pre-wrap;
        word-break: break-word;
        line-height: 1.35;
      }
      .meta {
        font-size: 13px;
        color: var(--muted);
        margin: 8px 0 12px;
      }
      .error {
        color: #b42318;
      }
    </style>
  </head>
  <body>
    <div class="wrap">
      <div class="card">
        <h1>API Events Logs</h1>
        <div class="muted">View recent lines from the API audit log.</div>
        <div class="controls">
          <label for="lines">Lines:</label>
          <input id="lines" type="number" min="1" max="1000" value="100" />
          <button id="refresh">Refresh</button>
          <a class="btn" href="/dashboard/logs/api-events/download">Download full log</a>
        </div>
        <div class="meta" id="meta">Loading...</div>
        <pre id="content"></pre>
      </div>
    </div>
    <script>
      async function loadLogs() {
        const meta = document.getElementById('meta');
        const content = document.getElementById('content');
        const linesInput = document.getElementById('lines');
        const lines = Number(linesInput.value || 100);
        try {
          meta.textContent = 'Loading...';
          content.textContent = '';
          const response = await fetch('/dashboard/logs/api-events/data?lines=' + lines);
          if (!response.ok) {
            throw new Error('HTTP ' + response.status);
          }
          const data = await response.json();
          const entries = Array.isArray(data.lines) ? data.lines : [];
          content.textContent = entries.join('\\n');
          meta.textContent = 'File: ' + data.filePath + ' | Displayed lines: ' + data.total;
        } catch (error) {
          meta.innerHTML = '<span class="error">Failed to load logs: ' + error + '</span>';
        }
      }

      function init() {
        const refresh = document.getElementById('refresh');
        refresh.addEventListener('click', loadLogs);
        loadLogs();
      }

      init();
    </script>
  </body>
</html>`;
}

@Controller('dashboard/logs')
@ApiExcludeController()
export class DashboardLogsController {
  constructor(private readonly config: WhatsappConfigService) {}

  @Get('api-events')
  @Header('Content-Type', 'text/html; charset=utf-8')
  page(): string {
    return getDashboardLogsPageHtml();
  }

  @Get('api-events/data')
  @UsePipes(new WAHAValidationPipe())
  async data(@Query() query: ApiEventsLogQuery) {
    const filePath = this.config.apiAuditLogFilePath;
    const lines = await readLastLines(filePath, query.lines);
    return {
      filePath,
      total: lines.length,
      lines,
    };
  }

  @Get('api-events/download')
  async download() {
    const filePath = this.config.apiAuditLogFilePath;
    try {
      await fs.access(filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException('API audit log file was not found');
      }
      throw error;
    }
    const stream = createReadStream(filePath);
    return new StreamableFile(stream, {
      type: 'application/x-ndjson',
      disposition: `attachment; filename=${path.basename(filePath)}`,
    });
  }
}
