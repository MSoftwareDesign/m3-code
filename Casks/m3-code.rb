cask "m3-code" do
  version "0.1.66"
  sha256 "e6a3b4f9bd2d68c06096e50fc31c00b9ac734cde11662fb308695ff1b338949b"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
