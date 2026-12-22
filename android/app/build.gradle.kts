import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
}

// 版本号统一从仓库根 package.json 读取，避免 Android 工程与主项目版本漂移
val rootPackageJson = rootProject.file("../package.json")
val appVersionName: String = Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
    .find(rootPackageJson.readText())
    ?.groupValues
    ?.get(1) ?: "0.0.0"
val appVersionCode: Int = appVersionName.split(".").let { parts ->
    (parts.getOrNull(0)?.toIntOrNull() ?: 0) * 10000 +
        (parts.getOrNull(1)?.toIntOrNull() ?: 0) * 100 +
        (parts.getOrNull(2)?.toIntOrNull() ?: 0)
}

// 发布签名：本机 android/keystore.properties（gitignored）指向 JKS；缺失时回退调试签名
val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) {
        FileInputStream(keystorePropsFile).use { load(it) }
    }
}

android {
    namespace = "cn.qiaoyukeji.zerobound"
    compileSdk = 34

    defaultConfig {
        applicationId = "cn.qiaoyukeji.zerobound"
        minSdk = 26
        targetSdk = 34
        versionCode = appVersionCode
        versionName = appVersionName
    }

    signingConfigs {
        if (keystorePropsFile.exists()) {
            create("release") {
                storeFile = rootProject.file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
        debug {
            // 调试包与发布包同包名，便于覆盖安装验证
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}
