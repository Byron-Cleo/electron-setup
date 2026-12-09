#requires -Version 5.1
<#
  One-time code-signing setup for Windows installers built by electron-builder.

  What it does:
    - Creates (or reuses) a self-signed code-signing certificate
    - Trusts it on THIS machine (Trusted Root + Trusted Publisher)
    - Exports a password-protected PFX to %USERPROFILE%\.eraeva-signing
    - Sets the CSC_LINK / CSC_KEY_PASSWORD user environment variables so every
      electron-builder Windows build is signed automatically

  Run once from an ELEVATED PowerShell:
    powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-codesign.ps1

  Then build with the normal command in a NEW terminal:
    npm run build:win

  IMPORTANT: a self-signed certificate removes the "Unknown publisher" prompt
  only on machines that trust it (this one). For a warning-free installer on
  every machine you must sign with a CA-issued (OV/EV) certificate instead:
  point CSC_LINK / CSC_KEY_PASSWORD at that PFX (or pass -PfxPath/-PfxPassword).
#>
[CmdletBinding()]
param(
  [string]$Subject = "CN=Eraeva POS System, O=Eraeva, C=NG",
  [string]$OutDir = (Join-Path $env:USERPROFILE ".eraeva-signing"),
  [string]$PfxPath,
  [string]$PfxPassword,
  [int]$Years = 5
)

$ErrorActionPreference = "Stop"

function Assert-Admin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw "Run this script in an elevated PowerShell (Run as administrator)."
  }
}

Assert-Admin
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

if (-not $PfxPath) { $PfxPath = Join-Path $OutDir "eraeva-codesign.pfx" }
$passwordFile = Join-Path $OutDir "eraeva-codesign.password"

if (Test-Path $PfxPath) {
  Write-Host "Using existing PFX: $PfxPath"
  if (Test-Path $passwordFile) {
    $plain = (Get-Content -Raw $passwordFile).Trim()
  } elseif ($PfxPassword) {
    $plain = $PfxPassword
  } else {
    throw "PFX exists but no password file at $passwordFile. Pass -PfxPassword."
  }
} else {
  Write-Host "Creating self-signed code-signing certificate..."
  $cert = Get-ChildItem Cert:\LocalMachine\My -CodeSigningCert |
    Where-Object { $_.Subject -eq $Subject } |
    Select-Object -First 1
  if (-not $cert) {
    $cert = New-SelfSignedCertificate `
      -Type CodeSigningCert `
      -Subject $Subject `
      -FriendlyName "Eraeva POS Code Signing" `
      -CertStoreLocation "Cert:\LocalMachine\My" `
      -KeyExportPolicy Exportable `
      -KeyUsage DigitalSignature `
      -KeyLength 2048 `
      -HashAlgorithm SHA256 `
      -NotAfter (Get-Date).AddYears($Years)
  }

  foreach ($storeName in "Root", "TrustedPublisher") {
    $store = New-Object System.Security.Cryptography.X509Certificates.X509Store($storeName, "LocalMachine")
    $store.Open("ReadWrite")
    if (-not ($store.Certificates | Where-Object { $_.Thumbprint -eq $cert.Thumbprint })) {
      $store.Add($cert)
      Write-Host "Trusted in LocalMachine\$storeName"
    }
    $store.Close()
  }

  $plain = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 28 | ForEach-Object { [char]$_ })
  $secure = ConvertTo-SecureString -String $plain -AsPlainText -Force
  Write-Host "Exporting PFX: $PfxPath"
  Export-PfxCertificate -Cert $cert -FilePath $PfxPath -Password $secure | Out-Null
  Set-Content -Path $passwordFile -Value $plain -NoNewline -Encoding ascii
  Write-Host "Certificate thumbprint: $($cert.Thumbprint)"
}

try {
  $me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  icacls $passwordFile /inheritance:r /grant:r "${me}:(R)" | Out-Null
} catch {
  Write-Warning "Could not restrict ACL on password file."
}

[Environment]::SetEnvironmentVariable("CSC_LINK", $PfxPath, "User")
[Environment]::SetEnvironmentVariable("CSC_KEY_PASSWORD", $plain, "User")
$env:CSC_LINK = $PfxPath
$env:CSC_KEY_PASSWORD = $plain

Write-Host ""
Write-Host "Done. Windows electron-builder builds will now be signed automatically."
Write-Host "  CSC_LINK         = $PfxPath"
Write-Host "  CSC_KEY_PASSWORD = (stored in user environment)"
Write-Host "Open a NEW terminal and run: npm run build:win"
