param(
    [string]$Sdk = "$env:LOCALAPPDATA/Android/Sdk",
    [string]$Certificate = "ourmemory-root.crt"
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

function Invoke-Tool([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program failed with exit code $LASTEXITCODE." }
}

$addressLine = Get-Content -LiteralPath .env | Where-Object { $_ -match '^OURMEMORY_VPN_IP=' } | Select-Object -First 1
if (!$addressLine -or $addressLine -notmatch '^OURMEMORY_VPN_IP=(\d{1,3}(?:\.\d{1,3}){3})$') {
    throw 'Set OURMEMORY_VPN_IP in .env before building the Android app.'
}
$vpnAddress = $Matches[1]
$certificatePath = (Resolve-Path -LiteralPath $Certificate).Path
$buildTools = Join-Path $Sdk 'build-tools/36.0.0'
$androidJar = Join-Path $Sdk 'platforms/android-36/android.jar'
if (!(Test-Path -LiteralPath $androidJar)) { throw 'Android SDK Platform 36 is required.' }

$jdkBin = Split-Path -Parent (Get-Command keytool.exe -ErrorAction Stop).Source
$javaHomeBefore = $env:JAVA_HOME
$env:JAVA_HOME = Split-Path -Parent $jdkBin
$build = Join-Path (Resolve-Path android).Path ('build/' + [Guid]::NewGuid().ToString('N'))
$release = Join-Path (Resolve-Path android).Path 'release'
$signing = Join-Path (Resolve-Path .).Path 'data/android-signing'
New-Item -ItemType Directory -Force $build,$release,$signing | Out-Null
$keyStore = Join-Path $signing 'ourmemory.p12'
$secretPath = Join-Path $signing 'password.dpapi'

try {
    $resources = Join-Path $build 'res'
    Copy-Item -LiteralPath android/res -Destination $resources -Recurse
    New-Item -ItemType Directory "$resources/raw","$resources/values","$build/generated","$build/classes","$build/dex" | Out-Null
    Copy-Item -LiteralPath $certificatePath -Destination "$resources/raw/ourmemory_root.crt"
    $trust = Get-Content -LiteralPath "$resources/xml/network_security_config.xml" -Raw
    $trust.Replace('OURMEMORY_HOST', $vpnAddress) | Set-Content -LiteralPath "$resources/xml/network_security_config.xml" -Encoding utf8
    "<resources><string name=`"ourmemory_origin`">https://$vpnAddress/</string></resources>" |
        Set-Content -LiteralPath "$resources/values/origin.xml" -Encoding utf8
    Copy-Item -LiteralPath public/lucide-license.txt -Destination "$resources/raw/lucide_license.txt"

    Invoke-Tool "$buildTools/aapt2.exe" @('compile','--dir',$resources,'-o',"$build/resources.zip")
    Invoke-Tool "$buildTools/aapt2.exe" @('link','-I',$androidJar,'--manifest','android/AndroidManifest.xml',
        '--java',"$build/generated",'-o',"$build/unsigned.apk","$build/resources.zip")
    Invoke-Tool "$jdkBin/javac.exe" @('--release','8','-encoding','UTF-8','-classpath',$androidJar,'-d',"$build/classes",
        "$build/generated/cn/ourmemory/app/R.java",'android/src/cn/ourmemory/app/MainActivity.java')
    Invoke-Tool "$jdkBin/jar.exe" @('--create','--file',"$build/classes.jar",'-C',"$build/classes",'.')
    Invoke-Tool "$buildTools/d8.bat" @('--lib',$androidJar,'--min-api','26','--output',"$build/dex","$build/classes.jar")
    Invoke-Tool "$jdkBin/jar.exe" @('--update','--file',"$build/unsigned.apk",'-C',"$build/dex",'classes.dex')
    Invoke-Tool "$buildTools/zipalign.exe" @('-f','4',"$build/unsigned.apk","$build/aligned.apk")

    if (!(Test-Path -LiteralPath $secretPath)) {
        if (Test-Path -LiteralPath $keyStore) { throw 'The existing signing key password file is missing.' }
        $secret = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
        ConvertTo-SecureString $secret -AsPlainText -Force | ConvertFrom-SecureString |
            Set-Content -LiteralPath $secretPath -Encoding ascii
    }
    $securePassword = Get-Content -LiteralPath $secretPath | ConvertTo-SecureString
    $env:OURMEMORY_APK_KEY_PASSWORD = [Net.NetworkCredential]::new('', $securePassword).Password
    if (!(Test-Path -LiteralPath $keyStore)) {
        Invoke-Tool "$jdkBin/keytool.exe" @('-genkeypair','-storetype','PKCS12','-keystore',$keyStore,
            '-alias','ourmemory','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=OurMemory',
            '-storepass:env','OURMEMORY_APK_KEY_PASSWORD','-keypass:env','OURMEMORY_APK_KEY_PASSWORD')
    }
    $signed = "$build/OurMemory.apk"
    Invoke-Tool "$buildTools/apksigner.bat" @('sign','--ks',$keyStore,'--ks-key-alias','ourmemory',
        '--ks-pass','env:OURMEMORY_APK_KEY_PASSWORD','--out',$signed,"$build/aligned.apk")
    Invoke-Tool "$buildTools/apksigner.bat" @('verify','--verbose',$signed)
    $published = Join-Path $release 'OurMemory.apk'
    [IO.File]::Move($signed, $published, $true)
    Get-FileHash -LiteralPath $published -Algorithm SHA256
} finally {
    $env:JAVA_HOME = $javaHomeBefore
    Remove-Item Env:OURMEMORY_APK_KEY_PASSWORD -ErrorAction SilentlyContinue
    $verifiedBuild = (Resolve-Path -LiteralPath $build).Path
    $buildRoot = (Resolve-Path -LiteralPath android/build).Path + [IO.Path]::DirectorySeparatorChar
    if ($verifiedBuild.StartsWith($buildRoot, [StringComparison]::OrdinalIgnoreCase)) {
        Remove-Item -LiteralPath $verifiedBuild -Recurse -Force
    }
}
