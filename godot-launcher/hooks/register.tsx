import type { EngineInterface, Register } from 'claude-code'

// The Godot editor to launch. Change this if Godot moves.
const GODOT_EXE =
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Godot Engine\\godot.windows.opt.tools.64.exe'

type Engine = EngineInterface

// The project found for the session root the band last checked.
let checkedRoot: string | undefined
let foundProject: string | undefined

// The Android emulator image that the Galaxy S26 Ultra presets run in.
// Create it in Android Studio's Device Manager; the mod never changes it.
const S26_AVD = 'Galaxy_S26_Ultra_API_35'

// Phones and the Steam Deck for the size picker. `w` x `h` are the native
// pixels in portrait. The Steam Deck is landscape only, so its alias has no
// -p/-l suffix. A device with an `avd` runs the Android build in that
// emulator; the others open a desktop window with the device's shape.
const DEVICES = [
  { name: 'iPhone 17', base: 'iphone17', w: 1206, h: 2622 },
  { name: 'iPhone 17 Pro Max', base: 'iphone17promax', w: 1320, h: 2868 },
  { name: 'Galaxy S26 Ultra', base: 's26ultra', w: 1440, h: 3120, avd: S26_AVD },
  { name: 'Steam Deck', base: 'steamdeck', w: 800, h: 1280, landscapeOnly: true },
].flatMap(({ name, base, w, h, landscapeOnly, avd }) => {
  const landscape = { alias: landscapeOnly ? base : `${base}-l`, name, w: h, h: w, avd, isLandscape: true }
  const portrait = { alias: `${base}-p`, name, w, h, avd, isLandscape: false }

  return (landscapeOnly ? [landscape] : [portrait, landscape]).map(device => ({
    ...device,
    label: `${device.name} (${device.w}x${device.h})`,
  }))
})

// The window sizes the band's picker offers. `default` adds no size flag.
const DEFAULT_SIZE = 'default'
const SIZE_OPTIONS = [
  { value: DEFAULT_SIZE, label: 'Project default' },
  ...['640x360', '960x540', '1280x720', '1600x900', '1920x1080', '720x1280', '1080x1920'].map(
    size => ({ value: size, label: size }),
  ),
  ...DEVICES.map(device => ({ value: device.alias, label: device.label })),
]
const SIZE_PATTERN = /^\d{2,5}x\d{2,5}$/

// A device preset's window fills this much of the work area, like an
// emulator's zoom to fit.
const MAX_SCREEN_FRACTION = 0.9

// The size picked in the band, used by Run game and a bare /godot run.
// Kept until Claude Code restarts.
let pickedSize: string | undefined

function trimSlashes(path: string): string {
  return path.replace(/[\\/]+$/, '')
}

function parentOf(path: string): string | undefined {
  const trimmed = trimSlashes(path)
  const cut = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'))
  if (cut <= 0) return undefined
  const parent = trimmed.slice(0, cut)
  // "C:" alone means the drive's current folder; keep the root slash.
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent
}

function nameOf(path: string): string {
  const trimmed = trimSlashes(path)
  return trimmed.slice(Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/')) + 1)
}

function joinPath(dir: string, name: string): string {
  return `${trimSlashes(dir)}\\${name}`
}

// Returns the folder holding project.godot at or above `start`.
async function findProject($: Engine, start: string): Promise<string | undefined> {
  let dir: string | undefined = trimSlashes(start).replace(/[\\/]project\.godot$/i, '')
  while (dir !== undefined) {
    if (await $.fs.exists(joinPath(dir, 'project.godot'))) return trimSlashes(dir)
    const parent = parentOf(dir)
    dir = parent === dir ? undefined : parent
  }

  return undefined
}

async function sessionProject($: Engine): Promise<string | undefined> {
  const root = await $.session.root()
  if (root !== checkedRoot) {
    checkedRoot = root
    foundProject = await findProject($, root)
  }

  return foundProject
}

// The project's GitHub board: the "| URL | ... |" row of its
// docs/process/project-board.md. The band draws often, so the file is read
// at most once per BOARD_CHECK_MS. No file or no row hides the button.
const BOARD_CHECK_MS = 5000
const BOARD_URL_ROW = /^\|\s*URL\s*\|\s*(https:\/\/[^\s|]+)\s*\|/im
let boardProject: string | undefined
let boardUrl: string | undefined
let boardCheckedAt = 0

async function projectBoardUrl($: Engine, project: string): Promise<string | undefined> {
  const now = await $.clock.now()
  if (project === boardProject && now - boardCheckedAt < BOARD_CHECK_MS) return boardUrl
  boardProject = project
  boardCheckedAt = now
  const file = joinPath(project, 'docs\\process\\project-board.md')
  try {
    boardUrl = (await $.fs.exists(file)) ? BOARD_URL_ROW.exec(await $.fs.read(file))?.[1] : undefined
  } catch {
    boardUrl = undefined
  }

  return boardUrl
}

// The desktop app's built-in browser, as /mcp lists it.
const BROWSER_SERVER = 'Claude_Browser'

// Opens `url` in a tab of the built-in browser.
async function openBoard($: Engine, url: string): Promise<string> {
  try {
    const result = await $.mcp.call(BROWSER_SERVER, 'preview_start', { url })
    if (!result.isError) return 'Opened the GitHub board in the built-in browser.'
    const text = result.content.map(block => block.text ?? '').join(' ').trim()

    return `The built-in browser did not open the board: ${text || 'no reason given'}`
  } catch (error) {
    return `The built-in browser did not open the board: ${error instanceof Error ? error.message : String(error)}`
  }
}

type Screen = { workWidth: number; workHeight: number }

// The primary monitor's work area, measured once per Claude Code process.
let measuredScreen: Screen | undefined

// Reads the work area in physical pixels, which Godot's --resolution uses.
// powershell.exe is not DPI aware until SetProcessDPIAware, and scaled
// values would shrink the window on a scaled display.
const MEASURE_SCRIPT = [
  'Add-Type -AssemblyName System.Windows.Forms',
  `Add-Type -Namespace W -Name N -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'`,
  '[void][W.N]::SetProcessDPIAware()',
  '$a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea',
  '@{ workWidth = $a.Width; workHeight = $a.Height } | ConvertTo-Json -Compress',
].join('\n')

async function measureScreen($: Engine): Promise<Screen | string> {
  if (measuredScreen !== undefined) return measuredScreen
  // The script goes in by environment to skip quoting.
  const { exitCode, stdout, stderr } = await $.process.run(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Invoke-Expression $env:GODOT_MEASURE'],
    { env: { GODOT_MEASURE: MEASURE_SCRIPT }, timeoutMs: 15000 },
  )
  try {
    if (exitCode !== 0) throw new Error(stderr.trim() || `exit code ${exitCode}`)
    const screen = JSON.parse(stdout) as Screen
    if (!(screen.workWidth > 0 && screen.workHeight > 0)) throw new Error('bad values')
    measuredScreen = screen

    return screen
  } catch (error) {
    return `Could not measure the screen: ${error instanceof Error ? error.message : String(error)}`
  }
}

// The largest window with the device's aspect ratio that fits the work area.
// Games that stretch or scale their interface lay out by aspect ratio, so
// this shows the device's layout at a size that is easy to see.
function deviceWindow(device: (typeof DEVICES)[number], screen: Screen): string {
  const fit = Math.min(
    (MAX_SCREEN_FRACTION * screen.workWidth) / device.w,
    (MAX_SCREEN_FRACTION * screen.workHeight) / device.h,
  )

  return `${Math.round(device.w * fit)}x${Math.round(device.h * fit)}`
}

// Starts Godot through Start-Process so the editor outlives the call and
// holds none of its pipes. The paths go in by environment to skip quoting.
// With `isEditor` false, Godot runs the project's main scene with no editor.
// A `size` (WxH) opens the game in a window of that size, even when the
// project is set to fullscreen. A device alias opens it in a window with
// the device's aspect ratio, sized to fit the screen.
async function launch($: Engine, project: string, isEditor = true, size?: string): Promise<string> {
  const alias = size?.toLowerCase()
  const device = DEVICES.find(d => d.alias === alias)
  if (size !== undefined && device === undefined && !SIZE_PATTERN.test(size)) {
    return `Size must look like 1280x720 or a device such as s26ultra-p, not ${size}.`
  }
  if (!(await $.fs.exists(GODOT_EXE))) {
    return `Godot was not found at ${GODOT_EXE}. Update GODOT_EXE in the godot-launcher mod.`
  }
  if (!isEditor && device?.avd !== undefined) {
    return startAndroidRun($, project, {
      kind: 'emulator',
      avd: device.avd,
      label: device.label,
      isLandscape: device.isLandscape,
    })
  }

  // A device preset turns into the exact WxH of its fitted window.
  let windowSize = size
  if (device !== undefined) {
    const screen = await measureScreen($)
    if (typeof screen === 'string') return screen
    windowSize = deviceWindow(device, screen)
  }

  const editorFlag = isEditor ? "'-e', " : ''
  const sizeFlags = windowSize === undefined ? '' : `, '--resolution', $env:GODOT_SIZE, '--windowed'`
  const script =
    `Start-Process -FilePath $env:GODOT_EXE -ArgumentList @(${editorFlag}'--path', ('"' + $env:GODOT_PROJECT + '"')${sizeFlags})`
  const { exitCode, stderr } = await $.process.run(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script],
    { env: { GODOT_EXE, GODOT_PROJECT: project, GODOT_SIZE: windowSize ?? '' }, timeoutMs: 15000 },
  )
  if (exitCode !== 0) return `Godot did not start: ${stderr.trim() || `exit code ${exitCode}`}`
  if (isEditor) return `Opening ${nameOf(project)} in Godot.`

  if (device !== undefined) return `Running ${nameOf(project)} as ${device.label}, window ${windowSize}.`

  return size === undefined ? `Running ${nameOf(project)}.` : `Running ${nameOf(project)} at ${size}.`
}

// Where an Android run goes: the emulator of a device preset, or the first
// real phone that adb sees.
type AndroidTarget =
  | { kind: 'emulator'; avd: string; label: string; isLandscape: boolean }
  | { kind: 'phone' }

// How long each step may take. A cold emulator boot and a first export
// (which imports the project first) each take minutes.
const EXPORT_TIMEOUT_MS = 9 * 60_000
const BOOT_TIMEOUT_MS = 4 * 60_000
const RECONNECT_TIMEOUT_MS = 45_000
const INSTALL_TIMEOUT_MS = 3 * 60_000
const ADB_TIMEOUT_MS = 30_000

// Step toasts go by quickly; an error stays up long enough to read.
const STEP_TOAST_MS = 6000
const ERROR_TOAST_MS = 20_000

// Each project builds into one APK, so a second run while one is in progress
// would overwrite the first one's build.
let isAndroidRunning = false

type Sdk = { adb: string; emulator: string }

// The Android SDK from ANDROID_HOME or ANDROID_SDK_ROOT, else where Android
// Studio installs it. An empty variable counts as unset.
async function androidSdk($: Engine): Promise<Sdk | string> {
  const home = (await $.env.get('ANDROID_HOME')) || (await $.env.get('ANDROID_SDK_ROOT'))
  const localAppData = await $.env.get('LOCALAPPDATA')
  const root = home || (localAppData ? joinPath(localAppData, 'Android\\Sdk') : undefined)
  if (root === undefined) return 'The Android SDK was not found. Install it with Android Studio, or set ANDROID_HOME.'
  const sdk = { adb: joinPath(root, 'platform-tools\\adb.exe'), emulator: joinPath(root, 'emulator\\emulator.exe') }
  if (!(await $.fs.exists(sdk.adb))) {
    return `adb was not found at ${sdk.adb}. Install Android SDK Platform-Tools in Android Studio's SDK Manager.`
  }

  return sdk
}

// Starts the adb server through Start-Process so it holds none of the call's
// pipes. A server that an adb command starts as its own child keeps that
// call's pipes open until the call times out. Godot's Android export stops
// the server when it exits (Editor Settings > Export > Android > Shutdown
// ADB on Exit), so a run starts it again after the build.
async function startAdbServer($: Engine, sdk: Sdk): Promise<void> {
  const script =
    '$p = Start-Process -FilePath $env:ADB_EXE -ArgumentList start-server -WindowStyle Hidden -PassThru; ' +
    'if (-not $p.WaitForExit(30000)) { exit 1 }; exit $p.ExitCode'
  const { exitCode, stderr } = await $.process.run(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', script],
    { env: { ADB_EXE: sdk.adb }, timeoutMs: 45_000 },
  )
  if (exitCode !== 0) throw new Error(`The adb server did not start: ${stderr.trim() || `exit code ${exitCode}`}`)
}

type AdbDevice = { serial: string; state: string }

// The devices `adb devices` lists. Its header and daemon messages have more
// than two words, so only device lines match.
async function adbDevices($: Engine, adb: string): Promise<AdbDevice[]> {
  const { exitCode, stdout, stderr } = await $.process.run([adb, 'devices'], { timeoutMs: ADB_TIMEOUT_MS })
  if (exitCode !== 0) throw new Error(stderr.trim() || `adb devices exit code ${exitCode}`)

  return stdout.split(/\r?\n/).flatMap(line => {
    const match = /^(\S+)\s+(\S+)$/.exec(line.trim())
    return match?.[1] === undefined || match[2] === undefined ? [] : [{ serial: match[1], state: match[2] }]
  })
}

function isEmulatorSerial(serial: string): boolean {
  return serial.startsWith('emulator-')
}

// A real phone, connected and authorized. An `unauthorized` or `offline`
// phone cannot take an install.
function isPhone(device: AdbDevice): boolean {
  return device.state === 'device' && !isEmulatorSerial(device.serial)
}

// The real phone adb last saw, for the band's Run on phone button. The band
// draws often, so adb runs at most once per PHONE_CHECK_MS, and in the
// background so a slow adb never holds the band.
const PHONE_CHECK_MS = 5000
let phoneSerial: string | undefined
let phoneCheckedAt = 0
let isCheckingPhone = false

async function checkPhone($: Engine): Promise<void> {
  const now = await $.clock.now()
  if (isCheckingPhone || now - phoneCheckedAt < PHONE_CHECK_MS) return
  isCheckingPhone = true
  phoneCheckedAt = now
  void (async () => {
    try {
      const sdk = await androidSdk($)
      phoneSerial = typeof sdk === 'string' ? undefined : (await adbDevices($, sdk.adb)).find(isPhone)?.serial
    } catch {
      phoneSerial = undefined
    } finally {
      isCheckingPhone = false
    }
  })()
}

type AndroidPreset = { name: string; packageName: string; architectures: Set<string> }

// The project's Android export preset from export_presets.cfg: its name for
// --export-debug, its package for the launch, and its architectures. The
// mod only reads the file; the user fixes it in Godot's Project > Export.
async function androidPreset($: Engine, project: string): Promise<AndroidPreset | string> {
  const file = joinPath(project, 'export_presets.cfg')
  const howToAdd = "Add one in Godot's Project > Export > Add... > Android."
  if (!(await $.fs.exists(file))) return `${nameOf(project)} has no export_presets.cfg. ${howToAdd}`

  // Each [preset.N] has its options in the [preset.N.options] after it.
  const sections = new Map<string, Map<string, string>>()
  let current: Map<string, string> | undefined
  for (const line of (await $.fs.read(file)).split(/\r?\n/)) {
    const header = /^\[(.+)\]$/.exec(line.trim())
    if (header?.[1] !== undefined) {
      current = new Map()
      sections.set(header[1], current)
      continue
    }
    const pair = /^([^=]+)=(.*)$/.exec(line)
    if (pair?.[1] !== undefined && pair[2] !== undefined) {
      current?.set(pair[1].trim(), pair[2].trim().replace(/^"(.*)"$/, '$1'))
    }
  }

  for (const [section, values] of sections) {
    if (!/^preset\.\d+$/.test(section) || values.get('platform') !== 'Android') continue
    const options = sections.get(`${section}.options`) ?? new Map<string, string>()
    const name = values.get('name') ?? ''
    const packageName = options.get('package/unique_name') ?? ''
    // Godot fills $genname in at export, so the package is not known here.
    if (packageName === '' || packageName.includes('$')) {
      return `The Android preset "${name}" of ${nameOf(project)} has no fixed package name. Set Package > Unique Name in Godot's Project > Export.`
    }
    const architectures = new Set(
      [...options].filter(([key, value]) => key.startsWith('architectures/') && value === 'true').map(([key]) => key.slice(14)),
    )

    return { name, packageName, architectures }
  }

  return `${nameOf(project)} has no Android export preset. ${howToAdd}`
}

// A short hash of the project path, so two projects with one name get
// different build folders.
function hashOf(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0

  return hash.toString(16)
}

// The last lines of a command's output that say what went wrong: its ERROR
// lines when it has some, else its last lines.
function tailOf(output: string, count = 4): string {
  const lines = output.split(/\r?\n/).map(line => line.trim()).filter(line => line !== '')
  const errors = lines.filter(line => /error|failed|failure/i.test(line))

  return (errors.length > 0 ? errors : lines).slice(-count).join(' | ')
}

// Exports a debug APK into a folder per project under the temp folder, so a
// press never changes the project's own files. Godot is run directly; it
// needs no shell and exits when the export is done.
async function exportApk($: Engine, project: string, preset: AndroidPreset): Promise<string> {
  const temp = await $.env.get('TEMP')
  if (!temp) throw new Error('TEMP is not set, so there is no folder for the APK.')
  const folder = joinPath(joinPath(temp, 'godot-launcher'), `${nameOf(project)}-${hashOf(project.toLowerCase())}`)
  const apk = joinPath(folder, `${nameOf(project)}.apk`)
  // Godot does not make the export folder; writing a file into it does.
  await $.fs.write(joinPath(folder, 'README.txt'), 'Debug builds made by the godot-launcher mod. Safe to delete.\n')

  const { exitCode, stdout, stderr } = await $.process.run(
    [GODOT_EXE, '--headless', '--path', project, '--export-debug', preset.name, apk],
    { timeoutMs: EXPORT_TIMEOUT_MS },
  )
  if (exitCode !== 0 || !(await $.fs.exists(apk))) {
    // A missing SDK path or debug keystore is in Godot's Editor Settings >
    // Export > Android; the error lines name it.
    throw new Error(
      `Godot export failed (exit code ${exitCode}): ${tailOf(`${stdout}\n${stderr}`)}. ` +
        "Check the preset in Project > Export and Editor Settings > Export > Android.",
    )
  }

  return apk
}

// The serial of the running emulator of `avd`, booted or not. `adb emu avd
// name` asks the emulator itself; its first line is the AVD's name.
async function findEmulator($: Engine, sdk: Sdk, avd: string): Promise<string | undefined> {
  for (const device of await adbDevices($, sdk.adb)) {
    if (!isEmulatorSerial(device.serial)) continue
    const { stdout } = await $.process.run([sdk.adb, '-s', device.serial, 'emu', 'avd', 'name'], {
      timeoutMs: ADB_TIMEOUT_MS,
    })
    if (stdout.split(/\r?\n/)[0]?.trim() === avd) return device.serial
  }

  return undefined
}

// Starts the emulator through Start-Process so it outlives the call and
// holds none of its pipes. The paths go in by environment to skip quoting.
async function startEmulator($: Engine, sdk: Sdk, avd: string): Promise<void> {
  if (!(await $.fs.exists(sdk.emulator))) {
    throw new Error(`The emulator was not found at ${sdk.emulator}. Install it in Android Studio's SDK Manager.`)
  }
  const list = await $.process.run([sdk.emulator, '-list-avds'], { timeoutMs: ADB_TIMEOUT_MS })
  if (!list.stdout.split(/\r?\n/).some(line => line.trim() === avd)) {
    throw new Error(`The emulator ${avd} does not exist. Create it in Android Studio's Device Manager.`)
  }
  const { exitCode, stderr } = await $.process.run(
    [
      'powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
      "Start-Process -FilePath $env:ANDROID_EMULATOR -ArgumentList @('-avd', $env:ANDROID_AVD)",
    ],
    { env: { ANDROID_EMULATOR: sdk.emulator, ANDROID_AVD: avd }, timeoutMs: 15000 },
  )
  if (exitCode !== 0) throw new Error(`The emulator did not start: ${stderr.trim() || `exit code ${exitCode}`}`)
}

// Waits in one PowerShell call until a device is ready, then prints its
// serial. With ADB_SERIAL, that is the device listed as `device` again (a
// phone reconnects after the adb server restarts). Else it is the emulator
// of ANDROID_AVD, once Android reports the boot complete. One call, so the
// wait is a process's time and not the hook's.
const WAIT_SCRIPT = [
  '$deadline = (Get-Date).AddMilliseconds([int]$env:WAIT_MS)',
  'while ((Get-Date) -lt $deadline) {',
  // A phone found by mDNS reconnects by itself; one connected by ip:port
  // needs adb connect again.
  `  if ($env:ADB_SERIAL -match ':\\d+$') { & $env:ADB_EXE connect $env:ADB_SERIAL | Out-Null }`,
  `  foreach ($line in (& $env:ADB_EXE devices)) {`,
  `    if ($line -notmatch '^(\\S+)\\s+device$') { continue }`,
  '    $serial = $Matches[1]',
  '    if ($env:ADB_SERIAL) { if ($serial -eq $env:ADB_SERIAL) { $serial; exit 0 }; continue }',
  `    if ($serial -notlike 'emulator-*') { continue }`,
  '    $name = (& $env:ADB_EXE -s $serial emu avd name | Select-Object -First 1)',
  '    if ("$name".Trim() -ne $env:ANDROID_AVD) { continue }',
  '    $booted = (& $env:ADB_EXE -s $serial shell getprop sys.boot_completed)',
  `    if ("$booted".Trim() -eq '1') { $serial; exit 0 }`,
  '  }',
  '  Start-Sleep -Seconds 2',
  '}',
  'exit 1',
].join('\n')

// Waits for the emulator of `avd` to boot, or for the phone `serial` to
// reconnect. The adb server starts first, outside the wait's pipes.
async function waitForDevice($: Engine, sdk: Sdk, wanted: { avd: string } | { serial: string }): Promise<string> {
  await startAdbServer($, sdk)
  const waitMs = 'avd' in wanted ? BOOT_TIMEOUT_MS : RECONNECT_TIMEOUT_MS
  const { exitCode, stdout } = await $.process.run(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Invoke-Expression $env:WAIT_SCRIPT'],
    {
      env: {
        WAIT_SCRIPT,
        ADB_EXE: sdk.adb,
        ANDROID_AVD: 'avd' in wanted ? wanted.avd : '',
        ADB_SERIAL: 'serial' in wanted ? wanted.serial : '',
        WAIT_MS: String(waitMs),
      },
      timeoutMs: waitMs + 30_000,
    },
  )
  const serial = stdout.trim().split(/\r?\n/).pop()?.trim()
  if (exitCode !== 0 || !serial) {
    throw new Error(
      'avd' in wanted
        ? `${wanted.avd} did not finish booting in ${waitMs / 60_000} minutes. ` +
            "Check the emulator for an open dialog, such as a crash report from an earlier run; it stops the boot until it is answered."
        : `${wanted.serial} did not come back to adb in ${waitMs / 1000} seconds. Wake the phone, check wireless debugging, and try again.`,
    )
  }

  return serial
}

// Locks the emulator's rotation once the game is in front, so the preset's
// name decides it and not the emulator's last state. Set earlier, the
// portrait-only home screen shown during the install puts it back, and a
// lock to the value already set does not turn a portrait screen.
// `cmd window user-rotation lock` applies at once and turns auto-rotate off.
const ROTATE_SCRIPT = [
  '$deadline = (Get-Date).AddSeconds(20)',
  'while ((Get-Date) -lt $deadline) {',
  '  $top = & $env:ADB_EXE -s $env:ADB_SERIAL shell dumpsys activity activities | Select-String topResumedActivity',
  '  if ("$top" -like "*$env:ANDROID_PACKAGE/*") { break }',
  '  Start-Sleep -Milliseconds 500',
  '}',
  '& $env:ADB_EXE -s $env:ADB_SERIAL shell cmd window user-rotation lock $env:ANDROID_ROTATION',
  'exit $LASTEXITCODE',
].join('\n')

async function rotateEmulator(
  $: Engine,
  sdk: Sdk,
  serial: string,
  packageName: string,
  isLandscape: boolean,
): Promise<void> {
  const { exitCode, stdout, stderr } = await $.process.run(
    ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', 'Invoke-Expression $env:ROTATE_SCRIPT'],
    {
      env: {
        ROTATE_SCRIPT,
        ADB_EXE: sdk.adb,
        ADB_SERIAL: serial,
        ANDROID_PACKAGE: packageName,
        // Android's rotation 1 is landscape, 0 portrait.
        ANDROID_ROTATION: isLandscape ? '1' : '0',
      },
      timeoutMs: 45_000,
    },
  )
  if (exitCode !== 0) throw new Error(tailOf(`${stdout}\n${stderr}`) || `exit code ${exitCode}`)
}

async function adbShell($: Engine, sdk: Sdk, serial: string, args: string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await $.process.run([sdk.adb, '-s', serial, 'shell', ...args], {
    timeoutMs: ADB_TIMEOUT_MS,
  })
  if (exitCode !== 0) throw new Error(`adb shell ${args.join(' ')}: ${tailOf(`${stdout}\n${stderr}`)}`)

  return stdout
}

// Runs one step of an Android run. A toast says the step started; an error
// names the step, which also says which step timed out.
async function step<T>($: Engine, title: string, work: () => Promise<T>): Promise<T> {
  $.ui.toast(`${title}...`, { timeoutMs: STEP_TOAST_MS })
  try {
    return await work()
  } catch (error) {
    throw new Error(`${title} failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}

// Builds, installs and starts the project on the target, one step at a
// time. The emulator boots while Godot builds.
async function runOnAndroid($: Engine, project: string, target: AndroidTarget): Promise<string> {
  const sdk = await androidSdk($)
  if (typeof sdk === 'string') throw new Error(sdk)
  const preset = await androidPreset($, project)
  if (typeof preset === 'string') throw new Error(preset)
  await startAdbServer($, sdk)

  let serial: string | undefined
  let where: string
  if (target.kind === 'emulator') {
    // The emulator image is x86_64; an APK without it does not install.
    if (!preset.architectures.has('x86_64')) {
      throw new Error(
        `The Android preset "${preset.name}" has no x86_64 build, which the emulator needs. Turn on Architectures > x86_64 in Godot's Project > Export.`,
      )
    }
    where = `the ${target.label} emulator`
    serial = await step($, `Checking for a running ${target.avd}`, () => findEmulator($, sdk, target.avd))
    if (serial === undefined) await step($, `Starting the emulator ${target.avd}`, () => startEmulator($, sdk, target.avd))
  } else {
    const phones = (await adbDevices($, sdk.adb)).filter(isPhone)
    const phone = phones[0]
    if (phone === undefined) {
      throw new Error('No phone is connected to adb. Connect it with USB or wireless debugging, then try again.')
    }
    if (!preset.architectures.has('arm64-v8a') && !preset.architectures.has('armeabi-v7a')) {
      throw new Error(
        `The Android preset "${preset.name}" has no ARM build, which phones need. Turn on Architectures > arm64-v8a in Godot's Project > Export.`,
      )
    }
    serial = phone.serial
    const model = (await adbShell($, sdk, serial, ['getprop', 'ro.product.model'])).trim()
    where = model === '' ? serial : `${model} (${serial})`
    if (phones.length > 1) {
      $.ui.toast(`${phones.length} phones are connected; using ${where}.`, { timeoutMs: STEP_TOAST_MS })
    }
  }

  const apk = await step($, `Building ${nameOf(project)} for Android (a minute or two)`, () =>
    exportApk($, project, preset),
  )
  // The export stopped the adb server; the wait starts it again.
  if (target.kind === 'phone' && serial !== undefined) {
    const phone = serial
    serial = await step($, `Waiting for ${where} to reconnect`, () => waitForDevice($, sdk, { serial: phone }))
  }
  if (target.kind === 'emulator') {
    serial = await step($, `Waiting for ${target.avd} to finish booting`, () =>
      waitForDevice($, sdk, { avd: target.avd }),
    )
  }
  const device = serial
  if (device === undefined) throw new Error('No device to install on.')

  // Godot writes an .idsig beside the APK, which makes adb install
  // incrementally: a process left serving the APK would hold the call open.
  const install = async () => {
    const argv = [sdk.adb, '-s', device, 'install', '--no-incremental', '-r', apk]
    const { exitCode, stdout, stderr } = await $.process.run(argv, {
      timeoutMs: INSTALL_TIMEOUT_MS,
    })
    return { isOk: exitCode === 0, output: `${stdout}\n${stderr}` }
  }
  await step($, `Installing on ${where}`, async () => {
    let result = await install()
    // A copy signed with another debug key (another Godot install made it)
    // cannot be updated, only replaced. On the emulator that loses only test
    // data; on a phone it would delete the player's saves, so that is theirs
    // to do.
    if (!result.isOk && result.output.includes('INSTALL_FAILED_UPDATE_INCOMPATIBLE')) {
      if (target.kind === 'phone') {
        throw new Error(
          `The ${preset.packageName} on the phone was signed by another Godot install. Uninstall it on the phone (this deletes its data), then try again.`,
        )
      }
      $.ui.toast(`The installed ${preset.packageName} was signed by another Godot install; replacing it.`, {
        timeoutMs: STEP_TOAST_MS,
      })
      await $.process.run([sdk.adb, '-s', device, 'uninstall', preset.packageName], { timeoutMs: ADB_TIMEOUT_MS })
      result = await install()
    }
    if (!result.isOk) throw new Error(tailOf(result.output))
  })
  await step($, `Starting ${nameOf(project)}`, async () => {
    const output = await adbShell($, sdk, device, [
      'monkey', '-p', preset.packageName, '-c', 'android.intent.category.LAUNCHER', '1',
    ])
    if (/aborted|No activities/i.test(output)) throw new Error(`${preset.packageName} has no launcher activity.`)
  })
  if (target.kind === 'emulator') {
    await step($, `Turning the emulator to ${target.isLandscape ? 'landscape' : 'portrait'}`, () =>
      rotateEmulator($, sdk, device, preset.packageName, target.isLandscape),
    )
  }

  return `${nameOf(project)} is running on ${where}.`
}

// Starts an Android run in the background and returns at once, so the band
// and /godot stay responsive through a build that takes minutes. Each step
// and the end show as toasts.
function startAndroidRun($: Engine, project: string, target: AndroidTarget): string {
  if (isAndroidRunning) return 'An Android run is already in progress. Wait for it to finish.'
  isAndroidRunning = true
  void runOnAndroid($, project, target)
    .then(text => $.ui.toast(text, { timeoutMs: STEP_TOAST_MS }))
    .catch((error: unknown) => {
      $.ui.toast(error instanceof Error ? error.message : String(error), { timeoutMs: ERROR_TOAST_MS })
    })
    .finally(() => {
      isAndroidRunning = false
    })

  const where = target.kind === 'emulator' ? `the ${target.label} emulator` : 'the connected phone'
  return `Running ${nameOf(project)} on ${where}. Progress shows here.`
}

// Splits `run [size] [path]` after the `run`. A first word that looks like a
// path (has a slash, a colon, a quote, or starts with a dot) is the path;
// any other first word is the size.
function parseRunArgs(rest: string): { size?: string; path: string } {
  const match = /^(\S+)\s*(.*)$/.exec(rest)
  if (match === null) return { path: '' }
  const [, first = '', after = ''] = match
  if (/[\\/:"]|^\./.test(first)) return { path: rest }

  return { size: first, path: after }
}

function unquote(text: string): string {
  return text.trim().replace(/^"(.*)"$/, '$1')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'godot',
      description:
        "Open this session's Godot project in the Godot editor, or the project at a path. " +
        '`/godot run [size] [path]` runs the game instead, at a window size if given. ' +
        'The size can be `WxH` or a device alias, such as `iphone17-p`. ' +
        '`s26ultra-p` and `s26ultra-l` build the Android version and run it in the ' +
        `${S26_AVD} emulator, in portrait or landscape.`,
    })

    return next(e)
  })

  on('command.run', { command: 'godot' }, async ($, e) => {
    const trimmed = e.args.trim()
    const runMatch = /^run(?:\s+(.*))?$/i.exec(trimmed)
    const run = runMatch === null ? undefined : parseRunArgs(runMatch[1] ?? '')
    const args = unquote(run === undefined ? trimmed : run.path)
    const start = args === '' ? await $.session.root() : args
    const project = await findProject($, start)
    if (project === undefined) {
      return { text: `No project.godot found at or above ${start}.` }
    }
    if (run === undefined) return { text: await launch($, project) }

    return { text: await launch($, project, false, run.size ?? pickedSize) }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const project = await sessionProject($)
    if (project === undefined) return next(e)
    // Refreshes phoneSerial in the background; this draw uses the last check.
    await checkPhone($)
    const board = await projectBoardUrl($, project)

    const ui = $.ui.resolve(e)
    const { Box, Button, Text } = ui

    return (
      <Box>
        <Text dimColor>Godot project: {nameOf(project)} </Text>
        <Button
          key="open-godot"
          label="Open in Godot"
          onPress={async () => $.ui.toast(await launch($, project))}
        />
        <Text> </Text>
        {'Select' in ui ? (
          <ui.Select
            key="run-size"
            label="Size:"
            options={SIZE_OPTIONS}
            value={pickedSize ?? DEFAULT_SIZE}
            onSelect={value => {
              pickedSize = value === DEFAULT_SIZE ? undefined : value
            }}
          />
        ) : null}
        <Text> </Text>
        <Button
          key="run-game"
          label="Run game"
          onPress={async () => $.ui.toast(await launch($, project, false, pickedSize))}
        />
        {phoneSerial === undefined ? null : <Text> </Text>}
        {phoneSerial === undefined ? null : (
          <Button
            key="run-phone"
            label="Run on phone"
            onPress={() => $.ui.toast(startAndroidRun($, project, { kind: 'phone' }))}
          />
        )}
        {board === undefined ? null : <Text> </Text>}
        {board === undefined ? null : (
          <Button
            key="github-board"
            label="GitHub board"
            onPress={async () => $.ui.toast(await openBoard($, board))}
          />
        )}
      </Box>
    )
  })
}
