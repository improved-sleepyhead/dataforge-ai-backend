// Backend CI pipeline for `dataforgeai-backend`.
//
// This pipeline is intentionally limited to BUILD, TEST and IMAGE PUBLISH.
// Deployment manifests (Helm/Kustomize), kubectl rollouts and environment
// promotion live in the dedicated `dataforgeai-deploy` repository
// (`Jenkinsfile.deploy`). See docs/INFRA.md §4.3 / §4.4.
//
// Stages mirror PRD §14.1 backend pipeline:
//
//   checkout -> install -> contract DTO check -> lint -> typecheck ->
//   unit tests -> integration tests -> prisma validate -> prisma generate ->
//   prisma migrate diff -> build image -> scan image -> push image ->
//   publish build metadata.
pipeline {
  agent {
    kubernetes {
      yaml '''
apiVersion: v1
kind: Pod
spec:
  containers:
    - name: node
      image: node:20-bookworm-slim
      command: ["sleep"]
      args: ["infinity"]
      env:
        - name: NPM_CONFIG_FUND
          value: "false"
        - name: NPM_CONFIG_AUDIT
          value: "false"
        - name: DATABASE_URL
          value: "postgresql://dataforge:dataforge@localhost:5432/dataforgeai"
      resources:
        requests:
          cpu: "500m"
          memory: "1Gi"
        limits:
          cpu: "2"
          memory: "4Gi"
    - name: kaniko
      image: gcr.io/kaniko-project/executor:v1.21.0-debug
      command: ["sleep"]
      args: ["infinity"]
      tty: true
    - name: trivy
      image: aquasec/trivy:0.49.0
      command: ["sleep"]
      args: ["infinity"]
'''
    }
  }

  options {
    timeout(time: 30, unit: "MINUTES")
    timestamps()
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: "30"))
  }

  environment {
    REGISTRY            = credentials("dataforge-registry-host")
    REGISTRY_NAMESPACE  = "dataforgeai"
    IMAGE_NAME          = "dataforgeai-backend"
    GIT_SHORT_SHA       = "${env.GIT_COMMIT?.take(12) ?: 'unknown'}"
    CONTRACT_VERSION    = "${env.CONTRACT_VERSION ?: 'unset'}"
    IMAGE_TAG           = "${env.GIT_COMMIT?.take(12) ?: 'unknown'}"
    IMAGE_TAG_CONTRACT  = "${env.CONTRACT_VERSION ?: 'noctr'}-${env.GIT_COMMIT?.take(12) ?: 'unknown'}"
  }

  stages {
    stage("Checkout") {
      steps {
        checkout scm
      }
    }

    stage("Install") {
      steps {
        container("node") {
          sh "node --version"
          sh "npm --version"
          sh "npm ci --no-audit --no-fund"
        }
      }
    }

    stage("Contract DTO check") {
      steps {
        container("node") {
          sh "npm run ci:contracts"
        }
      }
    }

    stage("Architecture check") {
      steps {
        container("node") {
          sh "npm run architecture:check"
        }
      }
    }

    stage("Lint") {
      steps {
        container("node") {
          sh "npm run lint:check"
        }
      }
    }

    stage("Typecheck") {
      steps {
        container("node") {
          sh "npm run typecheck"
        }
      }
    }

    stage("Prisma validate") {
      steps {
        container("node") {
          sh "npm run prisma:validate"
        }
      }
    }

    stage("Prisma generate") {
      steps {
        container("node") {
          sh "npm run prisma:generate"
        }
      }
    }

    stage("Prisma migrate diff") {
      steps {
        container("node") {
          sh "npm run prisma:migrate:diff"
        }
      }
    }

    stage("Unit tests") {
      steps {
        container("node") {
          sh "npm run test:unit"
        }
      }
    }

    stage("Integration tests") {
      steps {
        container("node") {
          sh "npm run test:integration"
        }
      }
    }

    stage("Build artifact") {
      steps {
        container("node") {
          sh "npm run build"
        }
      }
    }

    stage("Build image") {
      when {
        anyOf {
          branch "dev"
          branch "main"
          buildingTag()
        }
      }
      steps {
        container("kaniko") {
          sh """
            /kaniko/executor \\
              --context dir://${WORKSPACE} \\
              --dockerfile ${WORKSPACE}/Dockerfile \\
              --destination ${REGISTRY}/${REGISTRY_NAMESPACE}/${IMAGE_NAME}:${IMAGE_TAG} \\
              --destination ${REGISTRY}/${REGISTRY_NAMESPACE}/${IMAGE_NAME}:${IMAGE_TAG_CONTRACT} \\
              --build-arg GIT_SHA=${GIT_COMMIT} \\
              --build-arg CONTRACT_VERSION=${CONTRACT_VERSION} \\
              --no-push \\
              --tarPath ${WORKSPACE}/dataforgeai-backend.tar \\
              --digest-file ${WORKSPACE}/dataforgeai-backend.digest
          """
        }
      }
    }

    stage("Scan image") {
      when {
        anyOf {
          branch "dev"
          branch "main"
          buildingTag()
        }
      }
      steps {
        container("trivy") {
          sh """
            trivy image \\
              --input ${WORKSPACE}/dataforgeai-backend.tar \\
              --severity HIGH,CRITICAL \\
              --exit-code 1 \\
              --ignore-unfixed
          """
        }
      }
    }

    stage("Push image") {
      when {
        anyOf {
          branch "dev"
          branch "main"
          buildingTag()
        }
      }
      steps {
        container("kaniko") {
          // Re-run kaniko with --no-push removed and registry auth mounted.
          // Registry credentials (config.json) are projected into
          // /kaniko/.docker by the agent pod template.
          sh """
            /kaniko/executor \\
              --context dir://${WORKSPACE} \\
              --dockerfile ${WORKSPACE}/Dockerfile \\
              --destination ${REGISTRY}/${REGISTRY_NAMESPACE}/${IMAGE_NAME}:${IMAGE_TAG} \\
              --destination ${REGISTRY}/${REGISTRY_NAMESPACE}/${IMAGE_NAME}:${IMAGE_TAG_CONTRACT} \\
              --build-arg GIT_SHA=${GIT_COMMIT} \\
              --build-arg CONTRACT_VERSION=${CONTRACT_VERSION} \\
              --digest-file ${WORKSPACE}/dataforgeai-backend.digest
          """
        }
      }
    }

    stage("Publish build metadata") {
      steps {
        container("node") {
          script {
            def digest = "unknown"
            if (fileExists("dataforgeai-backend.digest")) {
              digest = readFile("dataforgeai-backend.digest").trim()
            }
            def metadata = [
              "image"           : "${REGISTRY}/${REGISTRY_NAMESPACE}/${IMAGE_NAME}",
              "imageTag"        : env.IMAGE_TAG,
              "imageTagContract": env.IMAGE_TAG_CONTRACT,
              "digest"          : digest,
              "gitCommit"       : env.GIT_COMMIT,
              "contractVersion" : env.CONTRACT_VERSION
            ]
            writeJSON file: "build-metadata.json", json: metadata, pretty: 2
            archiveArtifacts artifacts: "build-metadata.json", fingerprint: true
          }
        }
      }
    }
  }

  post {
    always {
      // Backend pipeline is build/test only.
      // Deployment, Helm/Kustomize, kubectl, manual approvals for stage/prod
      // and Prisma migration jobs all live in dataforgeai-deploy.
      echo "Backend CI complete. Deployment is owned by dataforgeai-deploy/Jenkinsfile.deploy."
    }
    failure {
      echo "Backend CI failed for ${env.GIT_COMMIT}. Investigate stage logs."
    }
  }
}
