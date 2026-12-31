cask "m3-code" do
  version "0.1.93"
  sha256 "f99c7acf0d509f5a01314c25756af9b284585c7844dcfa7044822191482e4d8d"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
