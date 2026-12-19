<#
.SYNOPSIS
  Export a clean public snapshot from a private-repo release tag and push it to public remotes.

.DESCRIPTION
  Implements the dual-repository rule in rules.md:
    - Private repository (Codeup) is the single source of truth for daily work.
    - Public repositories (GitHub / Gitee) only receive filtered release snapshots.
  The script archives the given tag, removes internal documents / local credentials / build
  artifacts according to the exclusion lists, verifies required public files, and (only with
  -Push) commits the snapshot on top of each public remote's main branch and pushes the tag.

  It never force-pushes and refuses to overwrite an existing tag on a public remote.

.PARAMETER Tag
  Release tag to export (e.g. v2.4.0). "HEAD" is accepted for a dry run only.

.PARAMETER Push
  Actually push the snapshot. Without this switch the script only prints the plan (DryRun).

.PARAMETER Remotes
  Public git remotes to publish to. Defaults to github and origin (Gitee).
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$Tag,
  [switch]$Push,
  [string[]]$Remotes = @('github', 'origin')
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  $OutputEncoding = [System.Text.Encoding]::UTF8
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch { }

# Resolve the repository root from the script location (pure PowerShell string handling).
# NOTE: Do NOT pass non-ASCII repository paths as arguments to native git on Windows PowerShell
# 5.1; Always Push-Location first and run git without a path argument.
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $scriptDir
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot '.git'))) {
  throw "Cannot locate the git repository root from script path: $scriptDir"
}

Push-Location -LiteralPath $repoRoot
try {
  & git rev-parse --is-inside-work-tree *> $null
  if ($LASTEXITCODE -ne 0) { throw 'Not inside a git repository.' }

  if ($Tag -ne 'HEAD') {
    & git rev-parse -q --verify "refs/tags/$Tag" *> $null
    if ($LASTEXITCODE -ne 0) {
      throw "Tag '$Tag' was not found. Create and push the release tag in the private repo first."
    }
  } elseif ($Push) {
    throw 'Tag=HEAD is only allowed for DryRun. Pass a real release tag for -Push.'
  }

  $commit = (& git rev-parse "$Tag^{commit}").Trim()
  $subject = (& git log -1 --pretty=format:'%h %s' $Tag).Trim()

  Write-Host '== Export public snapshot ==' -ForegroundColor Cyan
  Write-Host "Repo   : $repoRoot"
  Write-Host "Ref    : $Tag ($commit)"
  Write-Host "Commit : $subject"

  $tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('zerobound-export-' + [guid]::NewGuid().ToString('N'))
  $snapshotDir = Join-Path $tempRoot 'snapshot'
  $zipPath = Join-Path $tempRoot 'snapshot.zip'
  New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null

  try {
    & git archive --format=zip --output="$zipPath" $Tag
    if ($LASTEXITCODE -ne 0) { throw 'git archive failed.' }
    # .NET ZipFile has no noisy progress bar (Expand-Archive ignores ProgressPreference on PS 5.1).
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $snapshotDir)

    $removed = New-Object System.Collections.Generic.List[string]

    # 1) Directory exclusions (relative paths, forward slashes in the report).
    $dirExcludes = @(
      'docs/internal',
      '.workbuddy',
      'server/data',
      'store/screenshots/_work',
      'dist-portable',
      'dist-msix',
      'src-tauri/target',
      'src-tauri/resources',
      'certs',
      'ssl',
      'tls'
    )
    foreach ($rel in $dirExcludes) {
      $full = Join-Path $snapshotDir ($rel -replace '/', '\')
      if (Test-Path -LiteralPath $full) {
        Remove-Item -LiteralPath $full -Recurse -Force
        $removed.Add("$rel/")
      }
    }

    # 2) File exclusions (by file name pattern; .env.example stays public).
    $fileExcludes = @(
      'msix.identity.json',
      '.env',
      '.env.*',
      '*.pem',
      '*.key',
      '*.p12',
      '*.pfx',
      '*.miora',
      '*.db',
      '*.db-shm',
      '*.db-wal',
      '*.sqlite',
      '*.sqlite3',
      '*.log',
      '*.tmp',
      '*.bak',
      '*.orig',
      '*.swp',
      '*.pdb',
      'sfx-launcher.exe'
    )
    $files = Get-ChildItem -LiteralPath $snapshotDir -Recurse -Force -File
    foreach ($f in $files) {
      if ($f.Name -eq '.env.example') { continue }
      $hit = $false
      foreach ($pat in $fileExcludes) {
        if ($f.Name -like $pat) { $hit = $true; break }
      }
      if ($hit) {
        $rel = $f.FullName.Substring($snapshotDir.Length).TrimStart('\') -replace '\\', '/'
        $removed.Add($rel)
        Remove-Item -LiteralPath $f.FullName -Force
      }
    }

    # 3) Verify required public files exist after filtering.
    $required = @(
      'README.md',
      'rules.md',
      'CHANGELOG.md',
      'LICENSE',
      'NOTICE',
      'THIRD-PARTY-NOTICES.md',
      'docs/SPEC.md',
      'docs/PRD.md',
      'docs/ARCHITECTURE.md',
      'docs/DEPLOY.md',
      'docs/PRIVACY.md',
      'docs/TAURI-DESKTOP.md',
      'docs/PROXY-SUPPORT.md',
      'docs/FEASIBILITY-CLIENT-SERVER.md',
      'store/SUBMISSION.md'
    )
    $missing = @()
    foreach ($req in $required) {
      if (-not (Test-Path -LiteralPath (Join-Path $snapshotDir ($req -replace '/', '\')))) {
        $missing += $req
      }
    }
    if ($missing.Count -gt 0) {
      throw ('Required public files missing from snapshot: ' + ($missing -join ', '))
    }
    if (Test-Path -LiteralPath (Join-Path $snapshotDir 'docs\internal')) {
      throw 'docs/internal was not excluded; aborting.'
    }

    $kept = Get-ChildItem -LiteralPath $snapshotDir -Recurse -Force -File
    $totalBytes = ($kept | Measure-Object -Property Length -Sum).Sum
    if (-not $totalBytes) { $totalBytes = 0 }
    Write-Host ("Kept files : {0} ({1:N1} KB)" -f $kept.Count, ($totalBytes / 1KB))
    Write-Host 'Excluded (would not be published):'
    if ($removed.Count -eq 0) {
      Write-Host '  (none)'
    } else {
      foreach ($item in $removed) { Write-Host "  - $item" }
    }

    if (-not $Push) {
      Write-Host ''
      Write-Host 'DryRun complete; nothing was pushed. Re-run with -Push after reviewing the exclusion list.' -ForegroundColor Yellow
    } else {
      # Git writes progress (e.g. "To https://...") to stderr. With $ErrorActionPreference='Stop',
      # Windows PowerShell 5.1 turns that into a terminating NativeCommandError. Rely on
      # $LASTEXITCODE checks below instead of treating stderr output as failure.
      $ErrorActionPreference = 'Continue'
      $userName = (& git config user.name 2>$null | Select-Object -First 1)
      $userEmail = (& git config user.email 2>$null | Select-Object -First 1)
      if (-not $userName -or -not $userEmail) {
        throw 'git user.name / user.email must be configured before pushing.'
      }
      $userName = $userName.Trim()
      $userEmail = $userEmail.Trim()

      foreach ($remote in $Remotes) {
        # Do not pipe native output through Select-Object -First 1 here: in Windows PowerShell 5.1
        # stopping the pipeline early resets $LASTEXITCODE to -1 even when git succeeds.
        $url = & git remote get-url $remote 2>$null
        if ($LASTEXITCODE -ne 0 -or -not $url) { throw "Git remote not found: $remote" }
        $url = "$url".Trim()
        Write-Host ''
        Write-Host ">> Publishing to $remote ($url)" -ForegroundColor Cyan

        $existingTag = (& git ls-remote --tags $url "refs/tags/$Tag" 2>$null)
        if ($existingTag) {
          throw "Tag '$Tag' already exists on $remote; refusing to overwrite a published tag."
        }

        $cloneName = 'public-' + $remote
        $cloneDir = Join-Path $tempRoot $cloneName

        # Clone from tempRoot using a relative target name to avoid any non-ASCII path argument.
        Push-Location -LiteralPath $tempRoot
        try {
          & git clone --quiet --branch main --single-branch $url $cloneName
          if ($LASTEXITCODE -ne 0) { throw "git clone failed for $remote." }
        } finally {
          Pop-Location
        }

        Get-ChildItem -LiteralPath $cloneDir -Force |
          Where-Object { $_.Name -ne '.git' } |
          ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }

        Get-ChildItem -LiteralPath $snapshotDir -Force |
          ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $cloneDir -Recurse -Force }

        Push-Location -LiteralPath $cloneDir
        try {
          & git add -A
          if ($LASTEXITCODE -ne 0) { throw "git add failed for $remote." }

          $pending = & git status --porcelain
          if ($pending) {
            & git -c "user.name=$userName" -c "user.email=$userEmail" commit --quiet -m "chore(release): $Tag public snapshot"
            if ($LASTEXITCODE -ne 0) { throw "git commit failed for $remote." }
          } else {
            Write-Host '   (snapshot matches current public main; no new commit)'
          }

          & git -c "user.name=$userName" -c "user.email=$userEmail" tag -a $Tag -m "Release $Tag"
          if ($LASTEXITCODE -ne 0) { throw "git tag failed for $remote." }

          & git push origin 'HEAD:main'
          if ($LASTEXITCODE -ne 0) { throw "git push main failed for $remote (non-fast-forward? resolve manually, never force-push)." }

          & git push origin "refs/tags/$Tag"
          if ($LASTEXITCODE -ne 0) { throw "git push tag failed for $remote." }
        } finally {
          Pop-Location
        }

        Write-Host "   pushed: main + tag $Tag -> $remote" -ForegroundColor Green
      }

      Write-Host ''
      Write-Host ('Public export finished: ' + ($Remotes -join ', ')) -ForegroundColor Green
    }
  } finally {
    if (Test-Path -LiteralPath $tempRoot) {
      Remove-Item -LiteralPath $tempRoot -Recurse -Force
    }
  }
} finally {
  Pop-Location
}
