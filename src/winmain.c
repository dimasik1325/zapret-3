#define UNICODE
#define _UNICODE
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0601
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <windowsx.h>
#include <commctrl.h>
#include <winhttp.h>
#include <shellapi.h>
#include <shlobj.h>
#include <sddl.h>
#include <bcrypt.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#include "catalog.h"

#define APP_NAME L"LocalVPN"
#define WM_LOADED (WM_APP + 1)
#define WM_PROBED (WM_APP + 2)
#define ID_REFRESH 101
#define ID_COUNTRY 102
#define ID_LIST 103
#define ID_PROBE 104
#define ID_CONNECT 105
#define ID_STOP 106
#define ID_INSTALL 107
#define ID_SITE 108
#define ID_LOG 109
#define ID_FIND 110
static HWND window, title, subtitle, country, list, statusText, notes, logBox;
static HWND refreshBtn, probeBtn, connectBtn, stopBtn, installBtn, siteBtn,
    logLabel, findBtn;
static HFONT font, heading;
static Catalog catalog;
static int busy, connected, stopping, closeAfter, logVisible;
static HANDLE process, exitEvent, job;
static ULONGLONG started, stopStarted;
static wchar_t workDir[MAX_PATH], configPath[MAX_PATH], logPath[MAX_PATH];
static char logData[65537];

typedef struct {
  Catalog *cat;
  wchar_t error[256];
} LoadResult;
typedef struct {
  char ip[16];
  unsigned short port;
  int row;
  int ms;
} Probe;
static void wide(const char *s, wchar_t *out, int cap) {
  if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, out, cap))
    lstrcpynW(out, L"?", cap);
}
static void status(const wchar_t *text) { SetWindowTextW(statusText, text); }
static void controls(void) {
  int idle = !process && !busy;
  EnableWindow(refreshBtn, idle);
  EnableWindow(country, idle);
  EnableWindow(list, idle);
  EnableWindow(probeBtn, idle && catalog.count);
  EnableWindow(findBtn, idle && catalog.count);
  EnableWindow(connectBtn, idle && catalog.count);
  EnableWindow(stopBtn, process && !stopping);
}
static int selected(void) {
  int row = ListView_GetNextItem(list, -1, LVNI_SELECTED);
  if (row < 0)
    return -1;
  LVITEMW item = {0};
  item.mask = LVIF_PARAM;
  item.iItem = row;
  return ListView_GetItem(list, &item) ? (int)item.lParam : -1;
}
static void fill_list(void) {
  wchar_t filter[128];
  GetWindowTextW(country, filter, 128);
  SendMessageW(list, WM_SETREDRAW, FALSE, 0);
  ListView_DeleteAllItems(list);
  for (size_t i = 0; i < catalog.count; i++) {
    Server *s = &catalog.servers[i];
    wchar_t c[128], tmp[128];
    wide(s->country, c, 128);
    if (ComboBox_GetCurSel(country) > 0 && wcscmp(filter, c))
      continue;
    LVITEMW item = {0};
    item.mask = LVIF_TEXT | LVIF_PARAM;
    item.iItem = ListView_GetItemCount(list);
    item.pszText = c;
    item.lParam = (LPARAM)i;
    int row = ListView_InsertItem(list, &item);
    wide(s->ip, tmp, 128);
    ListView_SetItemText(list, row, 1, tmp);
    swprintf(tmp, 128, L"%.1f", s->speed / 1000000.0);
    ListView_SetItemText(list, row, 2, tmp);
    swprintf(tmp, 128, L"%lu", s->sessions);
    ListView_SetItemText(list, row, 3, tmp);
    if (s->ping)
      swprintf(tmp, 128, L"%lu мс*", s->ping);
    else
      lstrcpyW(tmp, L"—");
    ListView_SetItemText(list, row, 4, tmp);
    ListView_SetItemText(list, row, 5, L"Не проверен");
  }
  if (ListView_GetItemCount(list))
    ListView_SetItemState(list, 0, LVIS_SELECTED | LVIS_FOCUSED,
                          LVIS_SELECTED | LVIS_FOCUSED);
  SendMessageW(list, WM_SETREDRAW, TRUE, 0);
  InvalidateRect(list, NULL, TRUE);
}
static int by_score(const void *a, const void *b) {
  const Server *x = a, *y = b;
  return x->score < y->score ? 1 : x->score > y->score ? -1 : 0;
}
static DWORD WINAPI load_worker(void *arg) {
  (void)arg;
  LoadResult *r = calloc(1, sizeof(*r));
  if (!r) {
    PostMessageW(window, WM_LOADED, 0, 0);
    return 0;
  }
  r->cat = calloc(1, sizeof(Catalog));
  HINTERNET session = NULL, connection = NULL, request = NULL;
  char *body = NULL;
  size_t len = 0;
  if (!r->cat)
    goto done;
  session = WinHttpOpen(L"LocalVPN/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                        WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
  if (!session)
    goto done;
  WinHttpSetTimeouts(session, 10000, 10000, 15000, 15000);
  connection = WinHttpConnect(session, L"www.vpngate.net",
                              INTERNET_DEFAULT_HTTPS_PORT, 0);
  if (!connection)
    goto done;
  request = WinHttpOpenRequest(connection, L"GET", L"/api/iphone/", NULL,
                               WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                               WINHTTP_FLAG_SECURE);
  if (!request)
    goto done;
  DWORD redirect = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
  WinHttpSetOption(request, WINHTTP_OPTION_REDIRECT_POLICY, &redirect,
                   sizeof(redirect));
  if (!WinHttpSendRequest(request, WINHTTP_NO_ADDITIONAL_HEADERS, 0,
                          WINHTTP_NO_REQUEST_DATA, 0, 0, 0) ||
      !WinHttpReceiveResponse(request, NULL))
    goto done;
  DWORD code = 0, size = sizeof(code);
  if (!WinHttpQueryHeaders(
          request, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
          WINHTTP_HEADER_NAME_BY_INDEX, &code, &size,
          WINHTTP_NO_HEADER_INDEX) ||
      code != 200)
    goto done;
  body = malloc(MAX_FEED + 1);
  if (!body)
    goto done;
  ULONGLONG deadline = GetTickCount64() + 60000;
  for (;;) {
    DWORD n = 0;
    if (len >= MAX_FEED || GetTickCount64() > deadline)
      goto done;
    DWORD want = (DWORD)((MAX_FEED - len) > 32768 ? 32768 : (MAX_FEED - len));
    if (!WinHttpReadData(request, body + len, want, &n))
      goto done;
    if (!n)
      break;
    len += n;
  }
  if (catalog_parse(r->cat, body, len))
    qsort(r->cat->servers, r->cat->count, sizeof(Server), by_score);
done:
  if (!r->cat || !r->cat->count)
    lstrcpyW(
        r->error,
        L"Не удалось загрузить серверы по HTTPS. Возможно, VPN Gate недоступен "
        L"у провайдера. Проверьте интернет и попробуйте позже.");
  free(body);
  if (request)
    WinHttpCloseHandle(request);
  if (connection)
    WinHttpCloseHandle(connection);
  if (session)
    WinHttpCloseHandle(session);
  if (!PostMessageW(window, WM_LOADED, 0, (LPARAM)r)) {
    if (r->cat) {
      catalog_free(r->cat);
      free(r->cat);
    }
    free(r);
  }
  return 0;
}
static void refresh(void) {
  busy = 1;
  status(L"Загрузка серверов VPN Gate по HTTPS…");
  controls();
  HANDLE t = CreateThread(NULL, 0, load_worker, NULL, 0, NULL);
  if (t)
    CloseHandle(t);
  else {
    busy = 0;
    status(L"Не удалось запустить загрузку.");
    controls();
  }
}
static void tcp_probe(Probe *p) {
  p->ms = -1;
  SOCKET sock = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (sock != INVALID_SOCKET) {
    u_long mode = 1;
    ioctlsocket(sock, FIONBIO, &mode);
    struct sockaddr_in addr = {0};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(p->port);
    InetPtonA(AF_INET, p->ip, &addr.sin_addr);
    ULONGLONG before = GetTickCount64();
    int result = connect(sock, (struct sockaddr *)&addr, sizeof(addr));
    if (!result)
      p->ms = 0;
    else if (WSAGetLastError() == WSAEWOULDBLOCK) {
      fd_set writeSet, errors;
      FD_ZERO(&writeSet);
      FD_ZERO(&errors);
      FD_SET(sock, &writeSet);
      FD_SET(sock, &errors);
      struct timeval timeout = {4, 0};
      if (select(0, NULL, &writeSet, &errors, &timeout) > 0 &&
          FD_ISSET(sock, &writeSet)) {
        int error = 0, n = sizeof(error);
        if (!getsockopt(sock, SOL_SOCKET, SO_ERROR, (char *)&error, &n) &&
            !error)
          p->ms = (int)(GetTickCount64() - before);
      }
    }
    closesocket(sock);
  }
}
static DWORD WINAPI probe_worker(void *arg) {
  Probe *p = arg;
  tcp_probe(p);
  if (!PostMessageW(window, WM_PROBED, 0, (LPARAM)p))
    free(p);
  return 0;
}
#define SCAN_LIMIT 12
typedef struct {
  Probe probes[SCAN_LIMIT];
  int count;
} Scan;
static DWORD WINAPI scan_worker(void *arg) {
  Scan *scan = arg;
  Probe *result = calloc(1, sizeof(*result));
  if (result) {
    result->row = -1;
    result->ms = -1;
    for (int i = 0; i < scan->count; i++) {
      tcp_probe(&scan->probes[i]);
      if (scan->probes[i].ms >= 0) {
        *result = scan->probes[i];
        break;
      }
    }
  }
  free(scan);
  if (!PostMessageW(window, WM_PROBED, 1, (LPARAM)result))
    free(result);
  return 0;
}
static void find_server(void) {
  Scan *scan = calloc(1, sizeof(*scan));
  if (!scan)
    return;
  for (int row = 0;
       row < ListView_GetItemCount(list) && scan->count < SCAN_LIMIT; row++) {
    LVITEMW item = {0};
    item.mask = LVIF_PARAM;
    item.iItem = row;
    if (!ListView_GetItem(list, &item))
      continue;
    Server *s = &catalog.servers[item.lParam];
    Probe *p = &scan->probes[scan->count];
    char safe[MAX_PROFILE];
    if (!profile_sanitize(s->profile, s->ip, safe, sizeof(safe)))
      continue;
    strcpy(p->ip, s->ip);
    p->row = row;
    if (profile_endpoint(s->profile, s->ip, &p->port))
      scan->count++;
  }
  if (!scan->count) {
    free(scan);
    status(L"В выбранной стране нет совместимых профилей. Выберите другую "
           L"страну.");
    return;
  }
  busy = 1;
  controls();
  status(L"Поиск доступного TCP-сервера в выбранной стране: до 12 кандидатов, "
         L"до 48 секунд…");
  HANDLE t = CreateThread(NULL, 0, scan_worker, scan, 0, NULL);
  if (t)
    CloseHandle(t);
  else {
    free(scan);
    busy = 0;
    controls();
    status(L"Не удалось начать поиск.");
  }
}
static void probe(void) {
  int idx = selected();
  if (idx < 0) {
    status(L"Выберите сервер в таблице.");
    return;
  }
  Probe *p = calloc(1, sizeof(*p));
  if (!p)
    return;
  strcpy(p->ip, catalog.servers[idx].ip);
  p->row = ListView_GetNextItem(list, -1, LVNI_SELECTED);
  if (!profile_endpoint(catalog.servers[idx].profile, p->ip, &p->port)) {
    free(p);
    return;
  }
  busy = 1;
  controls();
  status(L"Проверка TCP-порта выбранного сервера (до 4 секунд)…");
  HANDLE t = CreateThread(NULL, 0, probe_worker, p, 0, NULL);
  if (t)
    CloseHandle(t);
  else {
    free(p);
    busy = 0;
    controls();
    status(L"Не удалось начать проверку.");
  }
}
static void read_log(void) {
  logData[0] = 0;
  HANDLE f = CreateFileW(logPath, GENERIC_READ,
                         FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                         NULL, OPEN_EXISTING, 0, NULL);
  if (f == INVALID_HANDLE_VALUE)
    return;
  LARGE_INTEGER len;
  DWORD got = 0;
  if (GetFileSizeEx(f, &len) && len.QuadPart > 65536) {
    LARGE_INTEGER off;
    off.QuadPart = len.QuadPart - 65536;
    SetFilePointerEx(f, off, NULL, FILE_BEGIN);
  }
  ReadFile(f, logData, 65536, &got, NULL);
  logData[got] = 0;
  CloseHandle(f);
  wchar_t *text = malloc((got + 1) * sizeof(wchar_t));
  if (text) {
    wide(logData, text, (int)got + 1);
    SetWindowTextW(logBox, text);
    free(text);
  }
}
static void cleanup(void) {
  if (process) {
    CloseHandle(process);
    process = NULL;
  }
  if (job) {
    CloseHandle(job);
    job = NULL;
  }
  if (exitEvent) {
    CloseHandle(exitEvent);
    exitEvent = NULL;
  }
  if (*configPath)
    DeleteFileW(configPath);
  if (*logPath)
    DeleteFileW(logPath);
  if (*workDir)
    RemoveDirectoryW(workDir);
  *workDir = *configPath = *logPath = 0;
  connected = stopping = 0;
  controls();
}
static int private_dir(void) {
  wchar_t temp[MAX_PATH];
  unsigned char random[12];
  if (!GetTempPathW(MAX_PATH, temp) || wcslen(temp) > MAX_PATH - 80 ||
      BCryptGenRandom(NULL, random, sizeof(random),
                      BCRYPT_USE_SYSTEM_PREFERRED_RNG))
    return 0;
  wchar_t suffix[32];
  for (int i = 0; i < 12; i++)
    swprintf(suffix + i * 2, 3, L"%02x", random[i]);
  swprintf(workDir, MAX_PATH, L"%lsLocalVPN-%ls", temp, suffix);
  PSECURITY_DESCRIPTOR sd = NULL;
  if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
          L"D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)", SDDL_REVISION_1, &sd, NULL))
    return 0;
  SECURITY_ATTRIBUTES sa = {sizeof(sa), sd, FALSE};
  BOOL ok = CreateDirectoryW(workDir, &sa);
  LocalFree(sd);
  if (!ok) {
    *workDir = 0;
    return 0;
  }
  swprintf(configPath, MAX_PATH, L"%ls\\connection.ovpn", workDir);
  swprintf(logPath, MAX_PATH, L"%ls\\connection.log", workDir);
  return 1;
}
static int find_openvpn(wchar_t *path) {
  wchar_t base[MAX_PATH];
  if (SUCCEEDED(SHGetFolderPathW(NULL, CSIDL_PROGRAM_FILES, NULL,
                                 SHGFP_TYPE_CURRENT, base))) {
    swprintf(path, MAX_PATH, L"%ls\\OpenVPN\\bin\\openvpn.exe", base);
    if (GetFileAttributesW(path) != INVALID_FILE_ATTRIBUTES)
      return 1;
  }
  return 0;
}
static void connect_vpn(void) {
  int idx = selected();
  if (idx < 0) {
    status(L"Сначала выберите сервер.");
    return;
  }
  wchar_t exe[MAX_PATH];
  if (!find_openvpn(exe)) {
    MessageBoxW(window,
                L"Установите официальный OpenVPN Community 2.6 или новее (x64) "
                L"с драйвером Wintun / TAP. Затем вернитесь сюда. Приложение "
                L"не скачивает и не запускает установщики автоматически.",
                APP_NAME, MB_ICONINFORMATION);
    ShellExecuteW(window, L"open", L"https://openvpn.net/community-downloads/",
                  NULL, NULL, SW_SHOWNORMAL);
    return;
  }
  static int consent = 0;
  if (!consent) {
    if (MessageBoxW(
            window,
            L"VPN Gate — публичные серверы добровольцев, а не доверенный "
            L"платный VPN. Операторы могут вести журналы и видеть "
            L"незашифрованный трафик. Используйте HTTPS.\n\nЗдесь нет kill "
            L"switch: при обрыве интернет может пойти напрямую. Защита IPv6 "
            L"включается через OpenVPN; при отсутствии поддержки подключение "
            L"может завершиться ошибкой.\n\nПодключиться?",
            L"Перед подключением", MB_YESNO | MB_ICONWARNING) != IDYES)
      return;
    consent = 1;
  }
  char *safe = malloc(MAX_PROFILE);
  if (!safe)
    return;
  if (!profile_sanitize(catalog.servers[idx].profile, catalog.servers[idx].ip,
                        safe, MAX_PROFILE)) {
    free(safe);
    status(L"Профиль отклонён: неподдерживаемые или небезопасные параметры. "
           L"Выберите другой сервер.");
    return;
  }
  if (!private_dir()) {
    free(safe);
    status(L"Не удалось создать защищённую папку конфигурации.");
    return;
  }
  HANDLE f = CreateFileW(configPath, GENERIC_WRITE, 0, NULL, CREATE_NEW,
                         FILE_ATTRIBUTE_NORMAL, NULL);
  DWORD wrote = 0;
  DWORD length = (DWORD)strlen(safe);
  BOOL ok = f != INVALID_HANDLE_VALUE &&
            WriteFile(f, safe, length, &wrote, NULL) && wrote == length;
  if (f != INVALID_HANDLE_VALUE)
    CloseHandle(f);
  SecureZeroMemory(safe, MAX_PROFILE);
  free(safe);
  if (!ok) {
    cleanup();
    status(L"Не удалось сохранить профиль.");
    return;
  }
  wchar_t eventName[96];
  swprintf(eventName, 96, L"Local\\LocalVPN-%lu-%llu", GetCurrentProcessId(),
           GetTickCount64());
  exitEvent = CreateEventW(NULL, TRUE, FALSE, eventName);
  job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
  limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (!exitEvent || !job ||
      !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits,
                               sizeof(limits))) {
    cleanup();
    status(L"Не удалось подготовить безопасный запуск OpenVPN.");
    return;
  }
  wchar_t cmd[4096];
  swprintf(cmd, 4096,
           L"\"%ls\" --config \"%ls\" --log \"%ls\" --service %ls 0 "
           L"--auth-retry none --auth-nocache --connect-timeout 12 "
           L"--connect-retry-max 1 --script-security 1 --allow-compression no "
           L"--data-ciphers AES-256-GCM:AES-128-GCM:AES-128-CBC:AES-256-CBC "
           L"--data-ciphers-fallback AES-128-CBC --redirect-gateway def1 ipv6 "
           L"--remote-cert-tls server --ifconfig-ipv6 fd15:53b6:dead::2/64 "
           L"fd15:53b6:dead::1 "
           L"--block-ipv6 --block-outside-dns --pull-filter ignore route-ipv6 "
           L"--pull-filter ignore ifconfig-ipv6 --pull-filter ignore "
           L"redirect-gateway --pull-filter ignore dhcp-option --dhcp-option "
           L"DNS 1.1.1.1 --dhcp-option DNS 9.9.9.9 --windows-driver wintun",
           exe, configPath, logPath, eventName);
  STARTUPINFOW si = {0};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi = {0};
  if (!CreateProcessW(exe, cmd, NULL, NULL, FALSE,
                      CREATE_NO_WINDOW | CREATE_SUSPENDED, NULL, workDir, &si,
                      &pi)) {
    cleanup();
    status(L"Не удалось запустить OpenVPN. Проверьте установку и права "
           L"администратора.");
    return;
  }
  if (!AssignProcessToJobObject(job, pi.hProcess)) {
    TerminateProcess(pi.hProcess, 1);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    cleanup();
    status(L"Не удалось изолировать процесс OpenVPN.");
    return;
  }
  process = pi.hProcess;
  if (ResumeThread(pi.hThread) == (DWORD)-1) {
    TerminateProcess(process, 1);
    CloseHandle(pi.hThread);
    cleanup();
    status(L"Ошибка запуска OpenVPN.");
    return;
  }
  CloseHandle(pi.hThread);
  started = GetTickCount64();
  connected = stopping = 0;
  SetWindowTextW(logBox, L"");
  status(
      L"Подключение… ожидаем подтверждение туннеля от OpenVPN (до 60 секунд).");
  controls();
}
static void disconnect_vpn(void) {
  if (!process || stopping)
    return;
  stopping = 1;
  stopStarted = GetTickCount64();
  SetEvent(exitEvent);
  status(L"Отключение… OpenVPN восстанавливает маршруты и DNS.");
  controls();
}
static char *last_message(char *text, const char *message) {
  char *last = NULL, *p = text;
  while ((p = strstr(p, message)) != NULL) {
    last = p;
    p++;
  }
  return last;
}
static void tick(void) {
  if (!process)
    return;
  read_log();
  if (WaitForSingleObject(process, 0) == WAIT_OBJECT_0) {
    DWORD code = 0;
    GetExitCodeProcess(process, &code);
    int stopped = stopping;
    cleanup();
    if (stopped)
      status(L"Отключено. VPN-туннель закрыт.");
    else {
      status(L"Туннель завершён или сервер отказал. Откройте журнал и "
             L"попробуйте другой сервер.");
      ShowWindow(logBox, SW_SHOW);
      ShowWindow(logLabel, SW_SHOW);
      logVisible = 1;
    }
    if (closeAfter)
      DestroyWindow(window);
    return;
  }
  char *ready = last_message(logData, "Initialization Sequence Completed");
  char *restart = last_message(logData, "SIGUSR1[");
  if (!stopping && connected && restart && (!ready || restart > ready)) {
    connected = 0;
    started = GetTickCount64();
    status(L"Связь с VPN потеряна. OpenVPN переподключается; без kill switch "
           L"возможен прямой трафик.");
  }
  if (!stopping && !connected && ready && (!restart || ready > restart)) {
    char end = ready[strlen("Initialization Sequence Completed")];
    if (end == '\r' || end == '\n' || end == 0) {
      connected = 1;
      status(L"VPN подключён: OpenVPN подтвердил создание туннеля. Доступ к "
             L"сайтам проверьте в браузере.");
    } else {
      disconnect_vpn();
      status(L"OpenVPN создал туннель с ошибками. Отключаемся: проверьте "
             L"журнал и выберите другой сервер.");
    }
  }
  if (!stopping && !connected && GetTickCount64() - started > 60000) {
    disconnect_vpn();
    status(L"За 60 секунд туннель не установлен. Отключаемся; затем выберите "
           L"другой сервер.");
  }
  if (stopping && GetTickCount64() - stopStarted > 15000) {
    TerminateJobObject(job, 1);
    WaitForSingleObject(process, 2000);
    read_log();
    cleanup();
    status(L"OpenVPN не ответил: процесс остановлен принудительно. Проверьте "
           L"маршруты/DNS; при проблемах перезагрузите ПК.");
    if (closeAfter)
      DestroyWindow(window);
  }
}
static HWND control(const wchar_t *cls, const wchar_t *text, DWORD style,
                    int id) {
  HWND h =
      CreateWindowExW(0, cls, text, WS_CHILD | WS_VISIBLE | style, 0, 0, 0, 0,
                      window, (HMENU)(INT_PTR)id, GetModuleHandleW(NULL), NULL);
  SendMessageW(h, WM_SETFONT, (WPARAM)font, TRUE);
  return h;
}
static void layout(void) {
  RECT r;
  GetClientRect(window, &r);
  int w = r.right, h = r.bottom;
  MoveWindow(title, 24, 16, w - 48, 38, TRUE);
  MoveWindow(subtitle, 24, 56, w - 48, 24, TRUE);
  MoveWindow(country, 24, 92, 250, 350, TRUE);
  MoveWindow(refreshBtn, 286, 90, 172, 32, TRUE);
  MoveWindow(probeBtn, 470, 90, 176, 32, TRUE);
  MoveWindow(installBtn, w - 226, 90, 202, 32, TRUE);
  int listH = h - 358;
  if (listH < 100)
    listH = 100;
  MoveWindow(list, 24, 136, w - 48, listH, TRUE);
  int y = 136 + listH + 12;
  MoveWindow(connectBtn, 24, y, 172, 38, TRUE);
  MoveWindow(stopBtn, 208, y, 150, 38, TRUE);
  MoveWindow(findBtn, 370, y, 188, 38, TRUE);
  MoveWindow(siteBtn, 570, y, 200, 38, TRUE);
  MoveWindow(statusText, 24, y + 48, w - 48, 42, TRUE);
  MoveWindow(notes, 24, y + 94, w - 48, 42, TRUE);
  MoveWindow(logLabel, 24, y + 141, w - 48, 20, TRUE);
  MoveWindow(logBox, 24, y + 163, w - 48, 45, TRUE);
}
static void init_ui(void) {
  font = CreateFontW(-15, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
                     DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
  heading =
      CreateFontW(-29, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE,
                  DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
  title = control(L"STATIC", L"LocalVPN  /  публичные VPN-серверы", SS_LEFT, 0);
  SendMessageW(title, WM_SETFONT, (WPARAM)heading, TRUE);
  subtitle =
      control(L"STATIC", L"Выберите страну → проверьте сервер → подключитесь",
              SS_LEFT, 0);
  country = control(WC_COMBOBOXW, L"",
                    CBS_DROPDOWNLIST | CBS_HASSTRINGS | WS_VSCROLL | WS_TABSTOP,
                    ID_COUNTRY);
  ComboBox_AddString(country, L"Все страны");
  ComboBox_SetCurSel(country, 0);
  refreshBtn = control(L"BUTTON", L"Обновить страны",
                       BS_PUSHBUTTON | WS_TABSTOP, ID_REFRESH);
  probeBtn = control(L"BUTTON", L"Проверить сервер", BS_PUSHBUTTON | WS_TABSTOP,
                     ID_PROBE);
  installBtn = control(L"BUTTON", L"Установить OpenVPN ↗",
                       BS_PUSHBUTTON | WS_TABSTOP, ID_INSTALL);
  list = CreateWindowExW(WS_EX_CLIENTEDGE, WC_LISTVIEWW, L"",
                         WS_CHILD | WS_VISIBLE | WS_TABSTOP | LVS_REPORT |
                             LVS_SINGLESEL | LVS_SHOWSELALWAYS,
                         0, 0, 0, 0, window, (HMENU)ID_LIST,
                         GetModuleHandleW(NULL), NULL);
  SendMessageW(list, WM_SETFONT, (WPARAM)font, TRUE);
  ListView_SetExtendedListViewStyle(
      list, LVS_EX_FULLROWSELECT | LVS_EX_DOUBLEBUFFER | LVS_EX_GRIDLINES);
  wchar_t *names[] = {L"Страна",  L"IP сервера", L"Мбит/с*",
                      L"Сессии*", L"Задержка*",  L"Проверка с этого ПК"};
  int widths[] = {174, 146, 90, 90, 100, 225};
  for (int i = 0; i < 6; i++) {
    LVCOLUMNW c = {0};
    c.mask = LVCF_TEXT | LVCF_WIDTH;
    c.pszText = names[i];
    c.cx = widths[i];
    ListView_InsertColumn(list, i, &c);
  }
  connectBtn = control(L"BUTTON", L"Подключиться",
                       BS_DEFPUSHBUTTON | WS_TABSTOP, ID_CONNECT);
  stopBtn =
      control(L"BUTTON", L"Отключиться", BS_PUSHBUTTON | WS_TABSTOP, ID_STOP);
  findBtn = control(L"BUTTON", L"Найти доступный", BS_PUSHBUTTON | WS_TABSTOP,
                    ID_FIND);
  siteBtn = control(L"BUTTON", L"Проверить внешний IP ↗",
                    BS_PUSHBUTTON | WS_TABSTOP, ID_SITE);
  statusText = control(L"STATIC", L"Готово к загрузке серверов.", SS_LEFT, 0);
  notes = control(
      L"STATIC",
      L"* Скорость, сессии и задержка — данные VPN Gate, не измерение с вашего "
      L"ПК. Проверка TCP ≠ рабочий VPN.\nПубличные серверы могут вести "
      L"журналы. Kill switch отсутствует; при обрыве возможен прямой доступ.",
      SS_LEFT, 0);
  logLabel = control(
      L"STATIC", L"Журнал OpenVPN (последние 64 КБ; может содержать ваш IP):",
      SS_LEFT, 0);
  logBox = control(L"EDIT", L"Здесь появится журнал подключения.",
                   ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL | WS_VSCROLL |
                       WS_BORDER,
                   ID_LOG);
  (void)logVisible;
  controls();
  layout();
  SetTimer(window, 1, 750, NULL);
}
static LRESULT CALLBACK wndproc(HWND h, UINT msg, WPARAM wp, LPARAM lp) {
  switch (msg) {
  case WM_CREATE:
    window = h;
    init_ui();
    PostMessageW(h, WM_COMMAND, ID_REFRESH, 0);
    return 0;
  case WM_SIZE:
    if (list)
      layout();
    return 0;
  case WM_GETMINMAXINFO:
    ((MINMAXINFO *)lp)->ptMinTrackSize.x = 1000;
    ((MINMAXINFO *)lp)->ptMinTrackSize.y = 650;
    return 0;
  case WM_COMMAND:
    switch (LOWORD(wp)) {
    case ID_REFRESH:
      if (!busy && !process)
        refresh();
      break;
    case ID_COUNTRY:
      if (HIWORD(wp) == CBN_SELCHANGE && !busy && !process)
        fill_list();
      break;
    case ID_PROBE:
      if (!busy && !process)
        probe();
      break;
    case ID_CONNECT:
      if (!busy && !process)
        connect_vpn();
      break;
    case ID_STOP:
      disconnect_vpn();
      break;
    case ID_INSTALL:
      ShellExecuteW(h, L"open", L"https://openvpn.net/community-downloads/",
                    NULL, NULL, SW_SHOWNORMAL);
      break;
    case ID_FIND:
      if (!busy && !process)
        find_server();
      break;
    case ID_SITE:
      ShellExecuteW(h, L"open", L"https://www.vpngate.net/en/", NULL, NULL,
                    SW_SHOWNORMAL);
      break;
    }
    return 0;
  case WM_LOADED: {
    LoadResult *r = (LoadResult *)lp;
    busy = 0;
    if (r && r->cat && r->cat->count) {
      catalog_free(&catalog);
      catalog = *r->cat;
      free(r->cat);
      r->cat = NULL;
      ComboBox_ResetContent(country);
      ComboBox_AddString(country, L"Все страны");
      for (size_t i = 0; i < catalog.count; i++) {
        wchar_t c[128];
        wide(catalog.servers[i].country, c, 128);
        if (ComboBox_FindStringExact(country, -1, c) == CB_ERR)
          ComboBox_AddString(country, c);
      }
      ComboBox_SetCurSel(country, 0);
      fill_list();
      wchar_t text[256];
      swprintf(text, 256,
               L"Загружено TCP-серверов: %zu · стран: %ld. Выберите сервер и "
               L"проверьте доступность.",
               catalog.count, (long)ComboBox_GetCount(country) - 1);
      status(text);
    } else
      status(r ? r->error : L"Недостаточно памяти для загрузки серверов.");
    if (r) {
      if (r->cat) {
        catalog_free(r->cat);
        free(r->cat);
      }
      free(r);
    }
    controls();
    return 0;
  }
  case WM_PROBED: {
    Probe *p = (Probe *)lp;
    busy = 0;
    if (p) {
      wchar_t text[100];
      if (p->ms >= 0)
        swprintf(text, 100, L"TCP доступен · %d мс", p->ms);
      else
        lstrcpyW(text, L"Нет ответа / закрыт");
      if (p->row >= 0)
        ListView_SetItemText(list, p->row, 5, text);
      if (wp && p->ms >= 0) {
        ListView_SetItemState(list, -1, 0, LVIS_SELECTED | LVIS_FOCUSED);
        ListView_SetItemState(list, p->row, LVIS_SELECTED | LVIS_FOCUSED,
                              LVIS_SELECTED | LVIS_FOCUSED);
        ListView_EnsureVisible(list, p->row, FALSE);
      }
      if (p->ms >= 0)
        status(L"TCP-порт доступен. Это ещё не VPN: нажмите «Подключиться» для "
               L"проверки туннеля.");
      else if (wp)
        status(L"Среди проверенных кандидатов доступных нет (проверено до 12). "
               L"Попробуйте другую страну или обновите список.");
      else
        status(L"Сервер не ответил за 4 секунды. Попробуйте другой сервер или "
               L"страну.");
      free(p);
    } else
      status(L"Недостаточно памяти для проверки.");
    controls();
    return 0;
  }
  case WM_TIMER:
    tick();
    return 0;
  case WM_CLOSE:
    if (process) {
      if (MessageBoxW(h, L"Отключить VPN и закрыть приложение?", APP_NAME,
                      MB_YESNO | MB_ICONQUESTION) == IDYES) {
        closeAfter = 1;
        disconnect_vpn();
      }
      return 0;
    }
    DestroyWindow(h);
    return 0;
  case WM_QUERYENDSESSION:
    if (process)
      SetEvent(exitEvent);
    return TRUE;
  case WM_ENDSESSION:
    if (wp && process) {
      SetEvent(exitEvent);
      WaitForSingleObject(process, 5000);
      cleanup();
    }
    return 0;
  case WM_DESTROY:
    KillTimer(h, 1);
    catalog_free(&catalog);
    DeleteObject(font);
    DeleteObject(heading);
    PostQuitMessage(0);
    return 0;
  }
  return DefWindowProcW(h, msg, wp, lp);
}
int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, LPWSTR command,
                    int show) {
  (void)previous;
  (void)command;
  HANDLE single =
      CreateMutexW(NULL, FALSE, L"Local\\LocalVPN.Desktop.Singleton");
  if (!single || GetLastError() == ERROR_ALREADY_EXISTS) {
    MessageBoxW(NULL, L"LocalVPN уже запущен.", APP_NAME, MB_ICONINFORMATION);
    if (single)
      CloseHandle(single);
    return 0;
  }
  SetProcessDPIAware();
  WSADATA wsa;
  if (WSAStartup(MAKEWORD(2, 2), &wsa)) {
    CloseHandle(single);
    return 1;
  }
  INITCOMMONCONTROLSEX ic = {sizeof(ic),
                             ICC_LISTVIEW_CLASSES | ICC_STANDARD_CLASSES};
  InitCommonControlsEx(&ic);
  WNDCLASSW wc = {0};
  wc.lpfnWndProc = wndproc;
  wc.hInstance = instance;
  wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
  wc.hIcon = LoadIconW(NULL, IDI_APPLICATION);
  wc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
  wc.lpszClassName = L"LocalVPN.Desktop";
  RegisterClassW(&wc);
  HWND h = CreateWindowExW(0, wc.lpszClassName, L"LocalVPN — Windows x64",
                           WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
                           1040, 720, NULL, NULL, instance, NULL);
  if (!h) {
    WSACleanup();
    CloseHandle(single);
    return 1;
  }
  ShowWindow(h, show);
  UpdateWindow(h);
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) {
    if (!IsDialogMessageW(h, &msg)) {
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
  }
  WSACleanup();
  CloseHandle(single);
  return 0;
}
