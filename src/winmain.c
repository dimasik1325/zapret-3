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
#include <sddl.h>
#include <bcrypt.h>
#include <ras.h>
#include <raserror.h>
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#include "catalog.h"
/* Values from the Windows SDK Ras.h; Zig 0.13 ships older declarations. */
#ifndef VS_SstpOnly
#define VS_SstpOnly 5
#endif
#ifndef RASNP_Ipv6
#define RASNP_Ipv6 0x00000008
#endif
#ifndef RASEO2_IPv6RemoteDefaultGateway
#define RASEO2_IPv6RemoteDefaultGateway 0x00002000
#endif
#define APP_NAME L"LocalVPN SSTP"
#define ENTRY_NAME L"LocalVPN-SSTP"
#define WM_LOADED (WM_APP + 1)
#define WM_PROBED (WM_APP + 2)
#define WM_RAS_EVENT (WM_APP + 3)
#define ID_REFRESH 101
#define ID_COUNTRY 102
#define ID_LIST 103
#define ID_PROBE 104
#define ID_CONNECT 105
#define ID_STOP 106
#define ID_HELP 107
#define ID_SITE 108
#define ID_LOG 109
#define ID_FIND 110
#define ID_HOST 111
#define ID_USER 112
#define ID_PASS 113
static HWND window, title, subtitle, country, list, statusText, notes, logBox;
static HWND refreshBtn, probeBtn, connectBtn, stopBtn, helpBtn, siteBtn,
    findBtn;
static HWND hostLabel, hostEdit, userLabel, userEdit, passLabel, passEdit,
    logLabel;
static HFONT font, heading;
static Catalog catalog;
static int busy, connected, stopping, closeAfter, hadError, slowStopWarned;
static HRASCONN ras;
static ULONGLONG started, stopStarted;
static wchar_t workDir[MAX_PATH], phonebook[MAX_PATH], lastFailure[720];
typedef struct {
  Catalog *cat;
  wchar_t error[256];
} LoadResult;
typedef struct {
  char ip[16];
  int row, ms;
} Probe;
typedef struct {
  HRASCONN conn;
  RASCONNSTATE state;
  DWORD error;
} RasEvent;
static void wide(const char *s, wchar_t *out, int cap) {
  if (!MultiByteToWideChar(CP_UTF8, 0, s, -1, out, cap))
    lstrcpynW(out, L"?", cap);
}
static void status(const wchar_t *text) { SetWindowTextW(statusText, text); }
static void log_line(const wchar_t *text) {
  if (GetWindowTextLengthW(logBox) > 30000)
    SetWindowTextW(logBox, L"[Старые сообщения удалены]\r\n");
  SendMessageW(logBox, EM_SETSEL, (WPARAM)-1, (LPARAM)-1);
  SendMessageW(logBox, EM_REPLACESEL, FALSE, (LPARAM)text);
  SendMessageW(logBox, EM_REPLACESEL, FALSE, (LPARAM)L"\r\n");
  SendMessageW(logBox, EM_SCROLLCARET, 0, 0);
}
static void failure(const wchar_t *text) {
  lstrcpynW(lastFailure, text, 720);
  hadError = 1;
  status(text);
  log_line(text);
}
static void ras_error(DWORD code) {
  wchar_t detail[512] = L"", message[720];
  if (RasGetErrorStringW(code, detail, 512) != ERROR_SUCCESS)
    FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS,
                   NULL, code, 0, detail, 512, NULL);
  swprintf(message, 720, L"Ошибка Windows RAS %lu (0x%08lX): %ls", code, code,
           *detail ? detail : L"описание недоступно");
  failure(message);
}
static void controls(void) {
  int idle = !ras && !busy;
  EnableWindow(refreshBtn, idle);
  EnableWindow(country, idle);
  EnableWindow(list, idle);
  EnableWindow(probeBtn, idle && catalog.count);
  EnableWindow(findBtn, idle && catalog.count);
  EnableWindow(connectBtn, idle);
  EnableWindow(stopBtn, ras && !stopping);
  EnableWindow(hostEdit, idle);
  EnableWindow(userEdit, idle);
  EnableWindow(passEdit, idle);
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
static void select_host(void) {
  int idx = selected();
  if (idx < 0)
    return;
  wchar_t host[128];
  wide(catalog.servers[idx].host, host, 128);
  SetWindowTextW(hostEdit, host);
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
    wide(s->host, tmp, 128);
    ListView_SetItemText(list, row, 1, tmp);
    wide(s->ip, tmp, 128);
    ListView_SetItemText(list, row, 2, tmp);
    swprintf(tmp, 128, L"%.1f", s->speed / 1000000.0);
    ListView_SetItemText(list, row, 3, tmp);
    ListView_SetItemText(list, row, 4, L"SSTP не подтверждён");
  }
  if (ListView_GetItemCount(list))
    ListView_SetItemState(list, 0, LVIS_SELECTED | LVIS_FOCUSED,
                          LVIS_SELECTED | LVIS_FOCUSED);
  SendMessageW(list, WM_SETREDRAW, TRUE, 0);
  InvalidateRect(list, NULL, TRUE);
  select_host();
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
  session = WinHttpOpen(L"LocalVPN-SSTP/2.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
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
  if (sock == INVALID_SOCKET)
    return;
  u_long mode = 1;
  ioctlsocket(sock, FIONBIO, &mode);
  struct sockaddr_in addr = {0};
  addr.sin_family = AF_INET;
  addr.sin_port = htons(443);
  if (InetPtonA(AF_INET, p->ip, &addr.sin_addr) != 1) {
    closesocket(sock);
    return;
  }
  ULONGLONG before = GetTickCount64();
  if (!connect(sock, (struct sockaddr *)&addr, sizeof(addr)))
    p->ms = 0;
  else if (WSAGetLastError() == WSAEWOULDBLOCK) {
    fd_set writes, errors;
    FD_ZERO(&writes);
    FD_ZERO(&errors);
    FD_SET(sock, &writes);
    FD_SET(sock, &errors);
    struct timeval timeout = {4, 0};
    if (select(0, NULL, &writes, &errors, &timeout) > 0 &&
        FD_ISSET(sock, &writes)) {
      int error = 0, n = sizeof(error);
      if (!getsockopt(sock, SOL_SOCKET, SO_ERROR, (char *)&error, &n) && !error)
        p->ms = (int)(GetTickCount64() - before);
    }
  }
  closesocket(sock);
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
static void probe(void) {
  int idx = selected();
  if (idx < 0) {
    status(L"Выберите кандидата в таблице.");
    return;
  }
  Probe *p = calloc(1, sizeof(*p));
  if (!p)
    return;
  strcpy(p->ip, catalog.servers[idx].ip);
  p->row = ListView_GetNextItem(list, -1, LVNI_SELECTED);
  busy = 1;
  controls();
  status(L"Проверяем TCP 443 по IP из каталога, не SSTP и не VPN…");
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
    Probe *p = &scan->probes[scan->count++];
    p->row = row;
    strcpy(p->ip, catalog.servers[item.lParam].ip);
  }
  if (!scan->count) {
    free(scan);
    status(L"В выбранной стране нет кандидатов.");
    return;
  }
  busy = 1;
  controls();
  status(L"Поиск TCP 443: до 12 кандидатов / 48 секунд. Поддержка SSTP пока "
         L"неизвестна.");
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
static int private_dir(void) {
  wchar_t temp[MAX_PATH];
  unsigned char random[12];
  DWORD n = GetTempPathW(MAX_PATH, temp);
  if (!n || n >= MAX_PATH - 80 ||
      BCryptGenRandom(NULL, random, sizeof(random),
                      BCRYPT_USE_SYSTEM_PREFERRED_RNG))
    return 0;
  wchar_t suffix[32];
  for (int i = 0; i < 12; i++)
    swprintf(suffix + i * 2, 3, L"%02x", random[i]);
  HANDLE token = NULL;
  DWORD needed = 0;
  TOKEN_USER *user = NULL;
  LPWSTR sid = NULL;
  PSECURITY_DESCRIPTOR sd = NULL;
  int ok = 0;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token))
    return 0;
  GetTokenInformation(token, TokenUser, NULL, 0, &needed);
  if (!needed)
    goto done;
  user = malloc(needed);
  if (!user || !GetTokenInformation(token, TokenUser, user, needed, &needed) ||
      !ConvertSidToStringSidW(user->User.Sid, &sid))
    goto done;
  wchar_t acl[512];
  swprintf(acl, 512, L"D:P(A;OICI;FA;;;%ls)(A;OICI;FA;;;SY)", sid);
  if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(
          acl, SDDL_REVISION_1, &sd, NULL))
    goto done;
  swprintf(workDir, MAX_PATH, L"%lsLocalVPN-SSTP-%ls", temp, suffix);
  SECURITY_ATTRIBUTES sa = {sizeof(sa), sd, FALSE};
  if (!CreateDirectoryW(workDir, &sa)) {
    *workDir = 0;
    goto done;
  }
  swprintf(phonebook, MAX_PATH, L"%ls\\connection.pbk", workDir);
  ok = 1;
done:
  if (sd)
    LocalFree(sd);
  if (sid)
    LocalFree(sid);
  free(user);
  CloseHandle(token);
  return ok;
}
static void cleanup(void) {
  ras = NULL;
  connected = stopping = 0;
  if (*phonebook) {
    RasDeleteEntryW(phonebook, ENTRY_NAME);
    DeleteFileW(phonebook);
    wchar_t backup[MAX_PATH];
    swprintf(backup, MAX_PATH, L"%ls.bak", phonebook);
    DeleteFileW(backup);
  }
  if (*workDir && !RemoveDirectoryW(workDir))
    log_line(L"Не удалось удалить временную папку. После закрытия приложения "
             L"её можно удалить вручную из %TEMP%\\LocalVPN-SSTP-*.");
  *workDir = *phonebook = 0;
  controls();
}
static void WINAPI ras_callback(HRASCONN conn, UINT message, RASCONNSTATE state,
                                DWORD error, DWORD extended) {
  (void)message;
  (void)extended;
  RasEvent *e = malloc(sizeof(*e));
  if (!e)
    return;
  e->conn = conn;
  e->state = state;
  e->error = error;
  if (!PostMessageW(window, WM_RAS_EVENT, 0, (LPARAM)e))
    free(e);
}
static DWORD sstp_device(wchar_t *name) {
  DWORD bytes = 0, count = 0;
  DWORD err = RasEnumDevicesW(NULL, &bytes, &count);
  if (err != ERROR_BUFFER_TOO_SMALL && err != ERROR_SUCCESS)
    return err;
  if (!bytes)
    return ERROR_DEVICE_DOES_NOT_EXIST;
  RASDEVINFOW *devices = calloc(1, bytes);
  if (!devices)
    return ERROR_NOT_ENOUGH_MEMORY;
  devices[0].dwSize = sizeof(*devices);
  err = RasEnumDevicesW(devices, &bytes, &count);
  if (!err) {
    err = ERROR_DEVICE_DOES_NOT_EXIST;
    for (DWORD i = 0; i < count; i++)
      if (!wcscmp(devices[i].szDeviceType, RASDT_Vpn) &&
          wcsstr(devices[i].szDeviceName, L"SSTP")) {
        lstrcpynW(name, devices[i].szDeviceName, RAS_MaxDeviceName + 1);
        err = ERROR_SUCCESS;
        break;
      }
  }
  free(devices);
  return err;
}
static void disconnect_vpn(void) {
  if (!ras || stopping)
    return;
  stopping = 1;
  stopStarted = GetTickCount64();
  slowStopWarned = 0;
  DWORD error = RasHangUpW(ras);
  if (error == ERROR_INVALID_HANDLE) {
    cleanup();
    status(hadError ? lastFailure : L"SSTP отключён.");
    if (closeAfter)
      DestroyWindow(window);
    return;
  }
  if (error)
    ras_error(error);
  else {
    status(L"Отключение SSTP средствами Windows…");
    log_line(L"Запрошен RasHangUp только собственного соединения.");
  }
  controls();
}
static void connect_vpn(void) {
  wchar_t host[128];
  char ascii[128];
  GetWindowTextW(hostEdit, host, 128);
  for (size_t i = 0; i <= wcslen(host); i++) {
    if (host[i] > 127) {
      status(L"Введите ASCII DNS-имя SSTP-сервера, не URL и не IP.");
      return;
    }
    ascii[i] = (char)host[i];
  }
  if (!valid_sstp_host(ascii)) {
    status(L"Нужно DNS-имя сервера без https://, порта и пути. IP не подходит "
           L"для проверки сертификата.");
    return;
  }
  if (!GetWindowTextLengthW(userEdit) || !GetWindowTextLengthW(passEdit)) {
    status(L"Введите имя пользователя и пароль. Для публичных VPN Gate обычно "
           L"vpn / vpn.");
    return;
  }
  static int consent = 0;
  if (!consent) {
    if (MessageBoxW(
            window,
            L"Подключение: встроенный SSTP Windows, без сторонних "
            L"VPN-программ.\n\nVPN Gate — публичные серверы добровольцев. Они "
            L"могут вести журналы и видеть незашифрованный трафик. Используйте "
            L"HTTPS.\n\nКаталог не подтверждает SSTP. TCP 443 может отвечать, "
            L"а VPN — нет. Kill switch отсутствует: при обрыве и через "
            L"IPv6/DNS возможен прямой трафик.\n\nРазрешить подключение?",
            APP_NAME, MB_YESNO | MB_ICONWARNING) != IDYES)
      return;
    consent = 1;
  }
  hadError = 0;
  lastFailure[0] = 0;
  wchar_t device[RAS_MaxDeviceName + 1];
  DWORD error = sstp_device(device);
  if (error) {
    ras_error(error);
    log_line(L"Не найден системный WAN Miniport (SSTP). Проверьте штатные "
             L"компоненты/службы VPN Windows; сторонний клиент не нужен.");
    return;
  }
  if (!private_dir()) {
    status(L"Не удалось создать приватную временную телефонную книгу.");
    return;
  }
  RASENTRYW entry = {0};
  entry.dwSize = sizeof(entry);
  entry.dwType = RASET_Vpn;
  entry.dwVpnStrategy = VS_SstpOnly;
  entry.dwfOptions = RASEO_RemoteDefaultGateway | RASEO_RequireMsCHAP2 |
                     RASEO_RequireDataEncryption;
  entry.dwfOptions2 = RASEO2_DontUseRasCredentials | RASEO2_DisableNbtOverIP |
                      RASEO2_IPv6RemoteDefaultGateway;
  entry.dwfNetProtocols = RASNP_Ip | RASNP_Ipv6;
  entry.dwFramingProtocol = RASFP_Ppp;
  entry.dwEncryptionType = ET_Require;
  entry.dwRedialCount = 0;
  entry.dwRedialPause = 0;
  lstrcpynW(entry.szDeviceType, RASDT_Vpn, RAS_MaxDeviceType + 1);
  lstrcpynW(entry.szDeviceName, device, RAS_MaxDeviceName + 1);
  lstrcpynW(entry.szLocalPhoneNumber, host, RAS_MaxPhoneNumber + 1);
  error = RasSetEntryPropertiesW(phonebook, ENTRY_NAME, &entry, sizeof(entry),
                                 NULL, 0);
  if (error) {
    ras_error(error);
    cleanup();
    return;
  }
  RASDIALPARAMSW params = {0};
  params.dwSize = sizeof(params);
  lstrcpyW(params.szEntryName, ENTRY_NAME);
  GetWindowTextW(userEdit, params.szUserName, UNLEN + 1);
  GetWindowTextW(passEdit, params.szPassword, PWLEN + 1);
  log_line(L"Начат SSTP: Windows RAS, только SSTP; автоматического отката на "
           L"PPTP/L2TP нет.");
  log_line(host);
  error = RasDialW(NULL, phonebook, &params, 1, (LPVOID)ras_callback, &ras);
  SecureZeroMemory(&params, sizeof(params));
  SetWindowTextW(passEdit, L"");
  started = GetTickCount64();
  connected = stopping = 0;
  if (error) {
    ras_error(error);
    if (ras)
      disconnect_vpn();
    else
      cleanup();
    return;
  }
  if (!ras) {
    cleanup();
    status(L"Windows не вернул дескриптор VPN-соединения.");
    return;
  }
  status(L"Windows устанавливает SSTP-туннель… до 60 секунд.");
  controls();
}
static void handle_ras_state(RASCONNSTATE state, DWORD error) {
  /* Normal hang-up callbacks may carry a user-disconnect error. Preserve the
     original failure (if any) rather than turning a requested stop into one. */
  if (stopping)
    return;
  if (error) {
    if (!hadError)
      ras_error(error);
    if (!stopping)
      disconnect_vpn();
    return;
  }
  if (state == RASCS_Connected) {
    if (!connected) {
      connected = 1;
      log_line(L"RASCS_Connected: Windows подтвердил SSTP-соединение.");
      status(L"SSTP подключён: подтверждено Windows. Проверьте сайты, внешний "
             L"IP и IPv6/DNS отдельно.");
    }
  } else if (state == RASCS_Disconnected) {
    if (!hadError) {
      failure(L"SSTP-соединение прервано. Возможен прямой трафик — kill switch "
              L"отсутствует.");
      log_line(L"Windows сообщил RASCS_Disconnected.");
    }
    disconnect_vpn();
  } else {
    if (connected) {
      connected = 0;
      started = GetTickCount64();
      status(
          L"Соединение SSTP потеряло готовность; проверяем состояние Windows.");
    }
  }
}
static void tick(void) {
  if (!ras)
    return;
  RASCONNSTATUSW cs = {0};
  cs.dwSize = sizeof(cs);
  DWORD error = RasGetConnectStatusW(ras, &cs);
  if (error == ERROR_INVALID_HANDLE) {
    int failed = hadError, wasStopping = stopping;
    cleanup();
    log_line(L"Дескриптор закрыт Windows. Выполнена попытка очистки временной "
             L"телефонной книги.");
    if (failed)
      status(lastFailure);
    else
      status(wasStopping ? L"SSTP отключён."
                         : L"SSTP завершён. Выберите другой сервер.");
    if (closeAfter)
      DestroyWindow(window);
    return;
  }
  if (error) {
    if (!hadError)
      ras_error(error);
    if (!stopping)
      disconnect_vpn();
  } else
    handle_ras_state(cs.rasconnstate, cs.dwError);
  if (ras && !stopping && !connected && GetTickCount64() - started > 60000) {
    failure(L"SSTP не установлен за 60 секунд. Попробуйте другой сервер; "
            L"подробности — в журнале.");
    disconnect_vpn();
  }
  if (ras && stopping && !slowStopWarned &&
      GetTickCount64() - stopStarted > 15000) {
    slowStopWarned = 1;
    status(L"Windows ещё завершает SSTP. Ожидаем закрытия дескриптора; чужие "
           L"VPN и службы не трогаем.");
    log_line(L"Завершение занимает больше 15 секунд. При зависании проверьте "
             L"системные сетевые подключения.");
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
  MoveWindow(helpBtn, w - 226, 90, 202, 32, TRUE);
  int listH = h - 454;
  if (listH < 100)
    listH = 100;
  MoveWindow(list, 24, 136, w - 48, listH, TRUE);
  int y = 136 + listH + 12;
  MoveWindow(hostLabel, 24, y, w - 48, 20, TRUE);
  MoveWindow(hostEdit, 24, y + 22, w - 48, 28, TRUE);
  MoveWindow(userLabel, 24, y + 58, 90, 24, TRUE);
  MoveWindow(userEdit, 116, y + 54, 180, 28, TRUE);
  MoveWindow(passLabel, 312, y + 58, 70, 24, TRUE);
  MoveWindow(passEdit, 386, y + 54, 210, 28, TRUE);
  MoveWindow(connectBtn, 24, y + 94, 172, 38, TRUE);
  MoveWindow(stopBtn, 208, y + 94, 150, 38, TRUE);
  MoveWindow(findBtn, 370, y + 94, 188, 38, TRUE);
  MoveWindow(siteBtn, 570, y + 94, 200, 38, TRUE);
  MoveWindow(statusText, 24, y + 142, w - 48, 42, TRUE);
  MoveWindow(notes, 24, y + 188, w - 48, 42, TRUE);
  MoveWindow(logLabel, 24, y + 234, w - 48, 20, TRUE);
  MoveWindow(logBox, 24, y + 256, w - 48, 48, TRUE);
}
static void init_ui(void) {
  font = CreateFontW(-15, 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE,
                     DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
  heading =
      CreateFontW(-29, 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE,
                  DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
  title = control(L"STATIC", L"LocalVPN SSTP  /  встроенный VPN Windows",
                  SS_LEFT, 0);
  SendMessageW(title, WM_SETFONT, (WPARAM)heading, TRUE);
  subtitle = control(L"STATIC",
                     L"Без стороннего VPN-движка и драйвера · Только SSTP · "
                     L"Никаких установщиков",
                     SS_LEFT, 0);
  country = control(WC_COMBOBOXW, L"",
                    CBS_DROPDOWNLIST | CBS_HASSTRINGS | WS_VSCROLL | WS_TABSTOP,
                    ID_COUNTRY);
  ComboBox_AddString(country, L"Все страны");
  ComboBox_SetCurSel(country, 0);
  refreshBtn = control(L"BUTTON", L"Обновить страны",
                       BS_PUSHBUTTON | WS_TABSTOP, ID_REFRESH);
  probeBtn = control(L"BUTTON", L"Проверить TCP 443",
                     BS_PUSHBUTTON | WS_TABSTOP, ID_PROBE);
  helpBtn = control(L"BUTTON", L"Как подключиться?", BS_PUSHBUTTON | WS_TABSTOP,
                    ID_HELP);
  list = CreateWindowExW(WS_EX_CLIENTEDGE, WC_LISTVIEWW, L"",
                         WS_CHILD | WS_VISIBLE | WS_TABSTOP | LVS_REPORT |
                             LVS_SINGLESEL | LVS_SHOWSELALWAYS,
                         0, 0, 0, 0, window, (HMENU)ID_LIST,
                         GetModuleHandleW(NULL), NULL);
  SendMessageW(list, WM_SETFONT, (WPARAM)font, TRUE);
  ListView_SetExtendedListViewStyle(
      list, LVS_EX_FULLROWSELECT | LVS_EX_DOUBLEBUFFER | LVS_EX_GRIDLINES);
  wchar_t *names[] = {L"Страна", L"DNS-кандидат SSTP", L"IP из каталога",
                      L"Мбит/с*", L"Проверка с этого ПК"};
  int widths[] = {140, 254, 136, 80, 290};
  for (int i = 0; i < 5; i++) {
    LVCOLUMNW c = {0};
    c.mask = LVCF_TEXT | LVCF_WIDTH;
    c.pszText = names[i];
    c.cx = widths[i];
    ListView_InsertColumn(list, i, &c);
  }
  hostLabel = control(L"STATIC",
                      L"SSTP-сервер (DNS-имя; можно ввести свой). Каталог не "
                      L"подтверждает поддержку SSTP:",
                      SS_LEFT, 0);
  hostEdit =
      control(L"EDIT", L"", WS_BORDER | ES_AUTOHSCROLL | WS_TABSTOP, ID_HOST);
  SendMessageW(hostEdit, EM_SETLIMITTEXT, 127, 0);
  userLabel = control(L"STATIC", L"Пользователь", SS_LEFT, 0);
  userEdit = control(L"EDIT", L"vpn", WS_BORDER | ES_AUTOHSCROLL | WS_TABSTOP,
                     ID_USER);
  SendMessageW(userEdit, EM_SETLIMITTEXT, UNLEN, 0);
  passLabel = control(L"STATIC", L"Пароль", SS_LEFT, 0);
  passEdit =
      control(L"EDIT", L"vpn",
              WS_BORDER | ES_PASSWORD | ES_AUTOHSCROLL | WS_TABSTOP, ID_PASS);
  SendMessageW(passEdit, EM_SETLIMITTEXT, PWLEN, 0);
  connectBtn = control(L"BUTTON", L"Подключить SSTP",
                       BS_DEFPUSHBUTTON | WS_TABSTOP, ID_CONNECT);
  stopBtn =
      control(L"BUTTON", L"Отключиться", BS_PUSHBUTTON | WS_TABSTOP, ID_STOP);
  findBtn =
      control(L"BUTTON", L"Найти TCP 443", BS_PUSHBUTTON | WS_TABSTOP, ID_FIND);
  siteBtn = control(L"BUTTON", L"Проверить внешний IP ↗",
                    BS_PUSHBUTTON | WS_TABSTOP, ID_SITE);
  statusText =
      control(L"STATIC",
              L"Готово. Можно загрузить каталог или ввести свой SSTP-сервер.",
              SS_LEFT, 0);
  notes = control(
      L"STATIC",
      L"* Скорость — сведения VPN Gate. Доступность TCP 443 не подтверждает "
      L"SSTP или интернет.\nПубличные VPN могут вести журналы. Kill switch "
      L"нет; возможны прямой трафик и IPv6/DNS-утечки.",
      SS_LEFT, 0);
  logLabel =
      control(L"STATIC", L"События Windows RAS (без пароля):", SS_LEFT, 0);
  logBox = control(L"EDIT", L"",
                   ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL | WS_VSCROLL |
                       WS_BORDER,
                   ID_LOG);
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
    ((MINMAXINFO *)lp)->ptMinTrackSize.x = 1040;
    ((MINMAXINFO *)lp)->ptMinTrackSize.y = 790;
    return 0;
  case WM_NOTIFY: {
    NMHDR *header = (NMHDR *)lp;
    if (header->idFrom == ID_LIST && header->code == LVN_ITEMCHANGED && !busy &&
        !ras) {
      NMLISTVIEW *change = (NMLISTVIEW *)lp;
      if (change->uNewState & LVIS_SELECTED)
        select_host();
    }
    return 0;
  }
  case WM_COMMAND:
    switch (LOWORD(wp)) {
    case ID_REFRESH:
      if (!busy && !ras)
        refresh();
      break;
    case ID_COUNTRY:
      if (HIWORD(wp) == CBN_SELCHANGE && !busy && !ras)
        fill_list();
      break;
    case ID_PROBE:
      if (!busy && !ras)
        probe();
      break;
    case ID_FIND:
      if (!busy && !ras)
        find_server();
      break;
    case ID_CONNECT:
      if (!busy && !ras)
        connect_vpn();
      break;
    case ID_STOP:
      disconnect_vpn();
      break;
    case ID_HELP:
      MessageBoxW(
          h,
          L"1. Выберите страну и кандидата или введите свой SSTP "
          L"DNS-сервер.\n2. Для VPN Gate обычно логин/пароль vpn / vpn.\n3. "
          L"«Найти TCP 443» проверяет до 12 IP, но не SSTP.\n4. Нажмите "
          L"«Подключить SSTP». Только Windows RAS может подтвердить "
          L"туннель.\n5. После попытки пароль стирается — введите его заново "
          L"для следующей попытки.\n\nНичего дополнительно устанавливать не "
          L"нужно. WAN Miniport (SSTP) и службы VPN Windows должны быть "
          L"исправны. Сертификаты проверяет Windows; проверки не отключаются.",
          APP_NAME, MB_ICONINFORMATION);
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
               L"Кандидатов: %zu · стран: %ld. Поддержка SSTP в каталоге не "
               L"указана; подключение проверит Windows.",
               catalog.count, (long)ComboBox_GetCount(country) - 1);
      status(text);
    } else
      status(r ? r->error : L"Недостаточно памяти для каталога.");
    if (r) {
      free(r->cat);
      free(r);
    }
    controls();
    return 0;
  }
  case WM_PROBED: {
    Probe *p = (Probe *)lp;
    busy = 0;
    if (p) {
      wchar_t text[160];
      if (p->ms >= 0)
        swprintf(text, 160, L"TCP 443: %d мс; SSTP неизвестен", p->ms);
      else
        lstrcpyW(text, L"TCP 443 не ответил");
      if (p->row >= 0)
        ListView_SetItemText(list, p->row, 4, text);
      if (wp && p->ms >= 0) {
        ListView_SetItemState(list, -1, 0, LVIS_SELECTED | LVIS_FOCUSED);
        ListView_SetItemState(list, p->row, LVIS_SELECTED | LVIS_FOCUSED,
                              LVIS_SELECTED | LVIS_FOCUSED);
        ListView_EnsureVisible(list, p->row, FALSE);
        select_host();
      }
      if (p->ms >= 0)
        status(L"TCP 443 по IP доступен. TLS/SSTP не проверены, DNS может "
               L"указывать на другой IP. Попробуйте «Подключить SSTP».");
      else
        status(wp ? L"Среди проверенных IP (до 12) TCP 443 недоступен. "
                    L"Попробуйте другую страну или свой SSTP-сервер."
                  : L"TCP 443 не ответил. Попробуйте другого кандидата.");
      free(p);
    } else
      status(L"Недостаточно памяти для проверки.");
    controls();
    return 0;
  }
  case WM_RAS_EVENT: {
    RasEvent *e = (RasEvent *)lp;
    if (e) {
      if (ras && e->conn == ras)
        handle_ras_state(e->state, e->error);
      free(e);
    }
    return 0;
  }
  case WM_TIMER:
    tick();
    return 0;
  case WM_CLOSE:
    if (ras) {
      if (MessageBoxW(h, L"Отключить SSTP и закрыть приложение?", APP_NAME,
                      MB_YESNO | MB_ICONQUESTION) == IDYES) {
        closeAfter = 1;
        disconnect_vpn();
      }
      return 0;
    }
    DestroyWindow(h);
    return 0;
  case WM_QUERYENDSESSION:
    if (ras)
      RasHangUpW(ras);
    return TRUE;
  case WM_ENDSESSION:
    if (wp && ras)
      RasHangUpW(ras);
    return 0;
  case WM_DESTROY:
    KillTimer(h, 1);
    SetWindowTextW(passEdit, L"");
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
  HANDLE single = CreateMutexW(NULL, FALSE, L"Local\\LocalVPN.SSTP.Singleton");
  if (!single || GetLastError() == ERROR_ALREADY_EXISTS) {
    MessageBoxW(NULL, L"LocalVPN SSTP уже запущен.", APP_NAME,
                MB_ICONINFORMATION);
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
  wc.lpszClassName = L"LocalVPN.SSTP";
  RegisterClassW(&wc);
  HWND h = CreateWindowExW(0, wc.lpszClassName,
                           L"LocalVPN SSTP — без стороннего VPN-клиента",
                           WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT,
                           1080, 840, NULL, NULL, instance, NULL);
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
