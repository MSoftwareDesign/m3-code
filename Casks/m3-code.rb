cask "m3-code" do
  version "0.1.80"
  sha256 "1253af6a4af67d349d9ffb3e80232c5b5cbf0a6dbb3683230eea15f43d6928d6"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
